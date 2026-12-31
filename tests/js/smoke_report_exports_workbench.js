// Focused smoke test for the Workbench's HTML report and CSV issue list
// downloads, on an invented audit.
// Proves: both entries lead Final report's More formats; neither
// download needs the Python runtime, the Word generator or the network, none
// of which a file:// copy has; Download HTML report saves one
// page named after the project whose findings areas, their order and the
// statement inputs heading come from the chosen report format, which also
// decides whether severity prints, whose detailed findings carry the text and
// screenshots the report preview composes, whose automated section groups
// errors by page with criterion links, and whose closing sections carry the
// limitations, follow-up actions and the unresolved Scanner review appendix;
// Download findings list (CSV) saves one row per failing check and per logged
// finding with criteria, levels, pages, addresses and recommendations; each
// download's confirmation names what to do next; and an audit with nothing
// to list saves no file and says why.
//
// Run: node tests/js/smoke_report_exports_workbench.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, bootWorkbench } = require('./helpers/boot-workbench');
const { orderedIn } = require('./helpers/ordering');
const { INVENTED_KIT_ID, inventedReportKitDocument } = require('./helpers/invented-report-kit');
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const shippedContract = require(path.join(ROOT, 'app', 'report-content-contract.js')).contractForKit(ReportDocument.KIT_ID);
const { REPORT_COPY, REPORT_TEXT, format: fill } = ReportDocument;
const H = REPORT_TEXT.headings;
const areaLabel = id => shippedContract.manual.areas.find(area => area.id === id).label;
const lineLead = template => template.split('{')[0];

let failures = 0;
const INTERNAL_NOTE = 'Internal-only coral lantern 79';
function assert(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function inventedAudit(kit, overrides = {}) {
	return {
		projectDetails: {
			'project-title': 'Example Service',
			'project-url': 'https://example.invalid/',
			'project-summary': 'An invented service for this smoke.',
			'tester-name': 'Alex Tester',
			'tester-department': 'Example Team',
			'audit-date': '2026-03',
			browsers: ['Chrome', 'Firefox'],
			assistiveTech: ['NVDA', 'VoiceOver'],
			'ios-device': 'iPhone (physical device)',
			contacts: [{ name: 'Alex Tester', email: 'alex@example.invalid', methods: ['email'] }],
			automatedTools: ['axe DevTools'],
		},
		preferences: { reportKit: kit, reportTextStyle: 'prose' },
		samplePages: [
			{ id: 'p-home', name: 'Home', url: 'https://example.invalid/' },
			{ id: 'p-search', name: 'Search', url: 'https://example.invalid/search' },
		],
		checklist: {
			'q-p1-alttext-exists': {
				answer: 'no',
				pages: ['p-home'],
				component: 'hero image',
				observed: 'The hero image has no text alternative. It is announced as a file name.',
				impact: 'Screen reader users miss the offer it shows',
				recommendation: 'Give the hero image a text alternative',
				image: PIXEL,
				screenshotCaption: 'Hero image with no text alternative',
			},
			'q-p1-alttext-infographic': { answer: 'yes', passResult: 'Charts carry a full text equivalent' },
			'q-p2-keyboard-access': { answer: 'no', pages: ['p-search'], observed: '=Filter chips cannot be reached with the keyboard', browserIssues: ['Firefox'] },
			'q-p5-page-language': { answer: 'untested', untestedReason: 'The language attribute could not be inspected' },
			's-summary-text': { details: 'Two barriers matter most.\n\nFix the keyboard barrier first.' },
		},
		findings: [{
			id: 101,
			section: 'p1-automated',
			tool: 'axe DevTools',
			description: 'Element has insufficient colour contrast. Seen on the search button.',
			wcagCriteria: [{ wcag: '1.4.3', wcagText: '1.4.3 Contrast (Minimum)' }],
			pages: ['p-search'],
			severity: 'serious',
			recommendation: 'Darken the search button text',
			images: [PIXEL],
		}],
		followUpItems: [{ id: 'fu-1', text: 'Fix the keyboard access to the filter chips', pages: ['p-search'], sourceRecommendations: ['q-p2-keyboard-access'] }],
		scannerReviewItems: [{ id: 'r-1', disposition: 'unresolved', description: 'Check the carousel pause control', ruleId: 'example-rule', page: 'p-home' }],
		reportReadinessOptions: { unresolvedReviewDisposition: 'appendix' },
		...overrides,
	};
}

// kitDocuments: report formats supplied to the page as an overlay supplies
// them, rebuilt in the page's realm so the contract's checks accept them.
function boot(audit, kitDocuments, printPreference = null) {
	const booted = bootWorkbench({
		beforeScripts(win) {
			if (kitDocuments) win.FettleReportKitDocuments = win.JSON.parse(JSON.stringify(kitDocuments));
			win.localStorage.setItem('a11yAuditData', JSON.stringify(audit));
			if (printPreference !== null) win.localStorage.setItem('a11yShowHowItPrints', printPreference);
		},
	});
	const { window } = booted;
	const downloads = [];
	const blobs = [];
	const NativeBlob = window.Blob;
	window.Blob = function (parts, options) {
		blobs.push({ text: (parts || []).map(part => typeof part === 'string' ? part : '').join(''), type: options && options.type });
		return new NativeBlob(parts, options);
	};
	window.URL.createObjectURL = () => 'blob:report-exports-smoke';
	window.URL.revokeObjectURL = () => {};
	const nativeClick = window.HTMLElement.prototype.click;
	window.HTMLElement.prototype.click = function () {
		if (this.tagName === 'A' && this.hasAttribute('download')) {
			downloads.push({ name: this.getAttribute('download'), ...blobs[blobs.length - 1] });
			return;
		}
		return nativeClick.call(this);
	};
	return { ...booted, downloads };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 30));
const sessionMessage = window => (window.document.getElementById('session-message-region')?.textContent || '').replace(/\s+/g, ' ').trim();
const parse = html => new JSDOM(html, { virtualConsole: new VirtualConsole() }).window.document;
const sectionHeadings = doc => [...doc.querySelectorAll('main > section > h2')].map(h => h.textContent);

function csvRecords(text) {
	const rows = [];
	let row = [];
	let field = '';
	let quoted = false;
	const body = text.replace(/^﻿/, '');
	for (let i = 0; i < body.length; i += 1) {
		const ch = body[i];
		if (quoted) {
			if (ch === '"' && body[i + 1] === '"') { field += '"'; i += 1; }
			else if (ch === '"') quoted = false;
			else field += ch;
		} else if (ch === '"') quoted = true;
		else if (ch === ',') { row.push(field); field = ''; }
		else if (ch === '\r' && body[i + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i += 1; }
		else field += ch;
	}
	return rows;
}

async function main() {
	console.log('Internal note export boundaries and filtered findings');
	{
		const audit = inventedAudit('twelve-area');
		audit.findings[0].internalNote = INTERNAL_NOTE;
		const secondNote = 'Second internal note';
		audit.findings.push({ ...audit.findings[0], id: 102, description: 'Keyboard shortcut coverage', recommendation: '', severity: '', pages: ['p-home'], internalNote: '' });
		const { window, document, downloads, close } = boot(audit);
		const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData'));
		const visible = () => Array.from(document.querySelectorAll('#finding-list-p1-automated .finding-item'), row => Number(row.dataset.findingId));
		assert(JSON.stringify(visible()) === '[101,102]', 'serious findings sort ahead of an unset severity');
		const filter = document.querySelector('.finding-filters [data-filter="search"]');
		filter.value = 'search button';
		filter.dispatchEvent(new window.Event('input', { bubbles: true }));
		assert(JSON.stringify(visible()) === '[101]', 'the live search hides the unmatched finding');
		document.querySelector('#finding-bulk-bar-p1-automated .finding-bulk-select-all-cb').click();
		assert(JSON.stringify(Array.from(document.querySelectorAll('.finding-select-checkbox:checked'), row => Number(row.dataset.findingId))) === '[101]', 'bulk selection is limited to the visible finding');
		document.querySelector('.finding-filter-download').click();
		const filteredCsv = downloads.find(d => d.name.endsWith(' filtered findings.csv'));
		assert(filteredCsv?.text.includes(audit.findings[0].description) && !filteredCsv.text.includes(audit.findings[1].description), 'the filtered CSV contains only the shown finding');
		document.getElementById('export-issue-csv-btn').click();
		await settle();
		const fullCsv = downloads.find(d => d.name.endsWith(' issues.csv'));
		assert(audit.findings.every(f => fullCsv?.text.includes(f.description)), 'the full findings CSV still contains both findings');
		document.querySelector('.finding-filter-clear').click();
		assert(JSON.stringify(visible()) === '[101,102]', 'clearing filters restores the hidden row');
		assert(!document.querySelector('.finding-select-checkbox[data-finding-id="102"]').checked, 'restoring a hidden row leaves its bulk selection clear');
		const progress = document.querySelector('#fs-details [data-page-id="p-home"] .sp-progress');
		progress.value = 'done';
		progress.dispatchEvent(new window.Event('change', { bubbles: true }));
		assert(stored().samplePages.find(page => page.id === 'p-home').progress === 'done'
			&& !stored().samplePages.find(page => page.id === 'p-search').progress, 'a page changes progress only when the auditor sets it');

		document.getElementById('export-html-report-btn').click();
		document.querySelector('[data-act="statement-download"]').click();
		document.getElementById('export-acr-btn').click();
		document.getElementById('export-openacr-btn').click();
		document.getElementById('export-earl-btn').click();
		await settle();
		const fileCount = downloads.length;
		assert(fileCount === 7, 'the filtered and full CSV, report, statement, ACR, OpenACR and EARL each downloaded', downloads.map(d => d.name).join(', '));
		assert(downloads.every(d => !d.text.includes(INTERNAL_NOTE) && !d.text.includes('internalNote')), 'the note stays out of the browser reports, statement, issue text in CSV and conformance files');
		const reply = new Promise(resolve => window.addEventListener('message', event => {
			if (event.data?.type === 'a11y-workbench-pages') resolve(event.data);
		}));
		window.dispatchEvent(new window.MessageEvent('message', { source: window, data: { type: 'a11y-scanner-request-pages' } }));
		const handoff = await Promise.race([reply, settle()]);
		assert(handoff?.samplePages.length === 2 && !JSON.stringify(handoff).includes(INTERNAL_NOTE) && !JSON.stringify(handoff).includes('internalNote'), 'the Scanner hand-off contains the sample without the internal note');

		document.querySelector('.finding-item[data-finding-id="102"] .edit-finding-btn').click();
		document.getElementById('finding-internal-note').value = secondNote;
		document.getElementById('finding-site-wide').click();
		document.getElementById('finding-needs-review').click();
		document.getElementById('finding-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
		document.querySelector('#finding-bulk-bar-p1-automated .finding-bulk-select-all-cb').click();
		document.querySelector('#finding-bulk-bar-p1-automated .finding-bulk-merge').click();
		assert(stored().findings.length === 1 && stored().findings[0].internalNote.includes(INTERNAL_NOTE)
			&& stored().findings[0].internalNote.includes(secondNote), 'merging keeps both internal notes in the audit');
		assert(stored().findings[0].siteWide && stored().findings[0].needsReview && stored().findings[0].pages.length === 2, 'merging preserves the two marks and the independent page choices');
		const previewToggle = '#details-for-q-p1-alttext-exists .linear-print-switch input';
		document.querySelector(previewToggle).click();
		const printPreference = window.localStorage.getItem('a11yShowHowItPrints');
		const savedAudit = stored();
		assert(!JSON.stringify(savedAudit).includes('a11yShowHowItPrints'), 'the preview preference stays outside the audit file');
		close();
		const reopened = boot(savedAudit, null, printPreference);
		assert(!reopened.document.querySelector(previewToggle).checked && reopened.document.querySelector('#details-for-q-p1-alttext-exists .linear-print-preview').hidden,
			'reopening in the same browser restores the preview preference');
		reopened.document.querySelector('.finding-item[data-finding-id="101"] .edit-finding-btn').click();
		assert(reopened.document.getElementById('finding-site-wide').checked
			&& reopened.document.getElementById('finding-needs-review').checked
			&& reopened.document.getElementById('finding-internal-note').value.includes(INTERNAL_NOTE)
			&& reopened.document.querySelector('#fs-details [data-page-id="p-home"] .sp-progress').value === 'done',
		'reopening the audit restores scope, review mark, internal note and page progress');
		reopened.close();
	}

	console.log('Twelve-area HTML report');
	{
		const { window, document, downloads, close } = boot(inventedAudit('twelve-area'));
		const menu = [...document.querySelectorAll('.generate-report-panel .generate-report-more .format-row button[id]')].map(b => b.id);
		assert(menu.indexOf('export-html-report-btn') === 0 && menu.indexOf('export-issue-csv-btn') === 1,
			'both entries lead Final report\'s More formats, HTML first', menu.join(','));
		assert(!!document.getElementById('export-json-btn')?.closest('.generate-report-actions') && !document.getElementById('export-json-btn').closest('details'),
			'Review and export stays in view outside More formats');
		const entryText = id => document.getElementById(id).textContent.trim();
		assert(entryText('export-html-report-btn') === WorkbenchCopy.reportExports.htmlMenuLabel && entryText('export-issue-csv-btn') === WorkbenchCopy.reportExports.csvMenuLabel, 'the entries carry their labels from the copy owner');
		document.getElementById('export-html-report-btn').click();
		await settle();
		const file = downloads.find(d => /\.html$/.test(d.name));
		assert(file && /^Example Service Accessibility Evaluation Report \d\d\.\d\d\.\d{4}\.html$/.test(file.name), 'the page is named after the project', file && file.name);
		assert(file && /^text\/html/.test(file.type), 'the file is saved as HTML');
		const doc = parse(file.text);
		assert(JSON.stringify(sectionHeadings(doc)) === JSON.stringify([
			H.executiveSummary, H.documentControl, H.scope, H.methodology, H.sample,
			H.conformance, H.automated, H.detailed, REPORT_COPY.limitations_heading,
			H.severity, H.followUp, H.statementInputs, REPORT_COPY.review_appendix_heading,
		]), 'sections follow the Word report order', sectionHeadings(doc).join(' | '));
		const text = doc.body.textContent.replace(/\s+/g, ' ');
		assert(doc.querySelector('h1').textContent === 'Example Service', 'the title block carries the project title');
		assert(text.includes('Alex Tester') && text.includes('Example Team') && text.includes('March 2026'), 'the byline names the tester, department and testing month');
		assert(text.includes('Two barriers matter most.') && doc.querySelectorAll('section')[0].querySelectorAll('p').length === 2, 'the executive summary keeps its paragraphs');
		assert(orderedIn(text, REPORT_TEXT.baselineAssistiveTech(''), 'NVDA', 'VoiceOver') && text.includes(REPORT_TEXT.baselineIos('iPhone')) && !text.includes(REPORT_TEXT.baselineAndroid('')), 'the support baseline lists the assistive technology and devices, and no platform nothing was tested on');
		const methodologyText = [...doc.querySelectorAll('main > section')].find(section => section.querySelector('h2').textContent === H.methodology).textContent.replace(/\s+/g, ' ');
		assert(orderedIn(methodologyText, lineLead(shippedContract.browser.prose.tested), 'Google Chrome', 'Firefox'), 'the methodology names the browsers tested');
		assert(doc.querySelector('a[href="https://example.invalid/search"]'), 'the sample lists each page with its address');
		const table = doc.querySelector('table');
		assert(table && [...table.querySelectorAll('tbody th')].some(th => /1\.1\.1/.test(th.textContent)), 'the conformance table has a row per criterion');
		const failRow = [...table.querySelectorAll('tbody tr')].find(tr => /1\.1\.1/.test(tr.querySelector('th').textContent));
		const outcomeOf = criterion => ([...table.querySelectorAll('tbody tr')].find(tr => tr.querySelector('th').textContent === criterion)?.querySelector('td:last-child').textContent) || '';
		assert(failRow && failRow.querySelector('td:last-child').textContent === outcomeOf('1.4.3') && outcomeOf('1.4.3') !== ''
			&& failRow.querySelector('td:last-child').textContent !== outcomeOf('3.1.1'), 'a failing criterion reads Fail',
			`${outcomeOf('1.1.1')} / ${outcomeOf('1.4.3')} / ${outcomeOf('3.1.1')}`);
		// Composition shared with the report preview.
		const detailed = doc.querySelectorAll('main > section')[7];
		const area = [...detailed.querySelectorAll('h3')].find(h => h.textContent === areaLabel('area-1-images'));
		assert(area, 'detailed findings head each area with its label');
		assert(detailed.textContent.includes('The hero image has no text alternative. It is announced as a file name.') && detailed.textContent.includes(fill(shippedContract.manual.prose.foundOn, { pages: 'Home' })), 'a failing check carries the composed report text');
		assert(detailed.querySelectorAll('h4').length >= 2, 'an area with several answered checks heads each entry');
		const figure = detailed.querySelector('figure img');
		assert(figure && figure.getAttribute('src').startsWith('data:image/png') && figure.getAttribute('alt') === 'Hero image with no text alternative', 'the check screenshot is embedded with its description as alternative text');
		assert([...detailed.querySelectorAll('h3')].some(h => h.textContent === areaLabel('area-12-language')), 'every area appears');
		const automated = doc.querySelectorAll('main > section')[6];
		assert(automated.querySelector('a[href^="https://"]') && automated.textContent.includes(fill(shippedContract.automated.prose.findingsSingular, { tool: 'axe DevTools' })), 'the automated section names the tool and its findings');
		const scopeItem = automated.querySelector('ul > li');
		const scopeText = scopeItem ? [...scopeItem.childNodes].filter(node => node.nodeName !== 'UL').map(node => node.textContent).join('').replace(' (opens in a new tab)', '').trim() : '';
		assert(scopeText === 'Search' && !!scopeItem.querySelector(':scope > ul > li'), 'automated findings are grouped under their page');
		assert(automated.querySelector('a[href*="w3.org"]')?.textContent.includes('1.4.3'), 'each automated finding links its WCAG criterion');
		const seriousLine = fill(shippedContract.severity.prose.findingSeverity, { severity: shippedContract.severity.levels.find(level => level.id === 'serious').label });
		assert(automated.textContent.includes(seriousLine), 'the twelve-area format prints the severity');
		const caption = automated.querySelector('figure figcaption')?.textContent || '';
		assert(orderedIn(caption, 'Element has insufficient colour contrast.', 'Search', 'axe DevTools', '1.4.3'), 'the automated screenshot carries its caption', caption);
		const limitations = doc.querySelectorAll('main > section')[8].textContent;
		assert(limitations.includes(REPORT_COPY.limitations_whole_check) && limitations.includes('The language attribute could not be inspected.'), 'testing limitations list the check that could not be tested');
		// Each action stands under the page it belongs to.
		const followUp = [...doc.querySelectorAll('main > section')[10].querySelectorAll('li')]
			.map(li => `${li.closest('ul').previousElementSibling.textContent}: ${li.textContent}`);
		assert(orderedIn(followUp[0] || '', 'Search', 'Fix the keyboard access to the filter chips')
			&& followUp.slice(1).some(line => orderedIn(line, 'Home', 'Give the hero image a text alternative')), 'follow-up lists the actions, then recommendations no action carries', followUp.join(' | '));
		const appendix = doc.querySelectorAll('main > section')[12].textContent;
		assert(orderedIn(appendix, 'Check the carousel pause control', fill(REPORT_COPY.review_appendix_rule, { rule: 'example-rule' }), fill(REPORT_COPY.review_appendix_page, { page: 'Home' })), 'the review appendix lists each unresolved review');
		assert(sessionMessage(window).includes(WorkbenchCopy.reportExports.htmlSaved), 'the confirmation names the next step', sessionMessage(window));
		close();
		// The composed report under the vendored axe engine. jsdom paints
		// nothing, so contrast is left to smoke_report_exports.js.
		const axeDom = new JSDOM(file.text, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
		axeDom.window.eval(fs.readFileSync(path.join(ROOT, 'extension', 'vendor', 'axe.min.js'), 'utf8'));
		const result = await axeDom.window.axe.run(axeDom.window.document, {
			runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
			rules: { 'color-contrast': { enabled: false } },
		});
		axeDom.window.close();
		assert(!result.violations.length, 'axe reports no violation in the composed report', JSON.stringify(result.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target.join(' ')).slice(0, 3) }))));
	}

	// The invented format lists its areas in reverse and prints no severity,
	// so the page must take its findings order, headings and severity from
	// the format rather than from the shipped one.
	console.log('Invented-format HTML report');
	{
		const kit = inventedReportKitDocument();
		kit.contract.manual.areas.reverse();
		const kitAreas = kit.contract.manual.areas.filter(area => area.questionIds.length);
		const audit = inventedAudit(INVENTED_KIT_ID, { reportReadinessOptions: {} });
		const { document, downloads, close } = boot(audit, [kit]);
		document.getElementById('export-html-report-btn').click();
		await settle();
		const doc = parse(downloads.find(d => /\.html$/.test(d.name)).text);
		const statementLabel = kitAreas.find(area => area.anchor.kind === 'section').label;
		assert(JSON.stringify(sectionHeadings(doc)) === JSON.stringify([
			H.documentControl, H.executiveSummary, H.scope, H.methodology, H.sample,
			H.conformance, H.automated, H.detailed, REPORT_COPY.limitations_heading,
			H.followUp, statementLabel,
		]), 'the format names the statement inputs section, and no appendix appears unless asked for', sectionHeadings(doc).join(' | '));
		const detailed = [...doc.querySelectorAll('main > section')].find(section => section.querySelector('h2').textContent === H.detailed);
		const areaHeadings = [...detailed.querySelectorAll('h3')].map(h => h.textContent);
		assert(JSON.stringify(areaHeadings) === JSON.stringify(kitAreas.filter(area => area.anchor.kind === 'area').map(area => area.label)),
			'the findings follow the format\'s own area order and headings', areaHeadings.join(' | '));
		assert(areaHeadings[0] === '12. Example section L' && areaHeadings.every(label => /^\d+\. Example section [A-L]$/.test(label)), 'numbered format headings head the findings', areaHeadings[0]);
		assert(detailed.textContent.includes('The hero image has no text alternative.'), 'a failing check sits under the format\'s heading');
		assert(!doc.body.textContent.includes('Severity: Serious') && !sectionHeadings(doc).includes('Severity definitions'), 'a format that prints no severity shows neither the severity nor its scale');
		assert(orderedIn(doc.querySelectorAll('main > section')[0].textContent, REPORT_TEXT.contactLine, 'Alex Tester', 'alex@example.invalid'), 'the contact line names the first contact');
		close();
	}

	console.log('CSV issue list');
	{
		const { window, document, downloads, close } = boot(inventedAudit('twelve-area'));
		document.getElementById('export-issue-csv-btn').click();
		await settle();
		const file = downloads.find(d => /\.csv$/.test(d.name));
		assert(file && /^Example Service Accessibility Evaluation Report \d\d\.\d\d\.\d{4} issues\.csv$/.test(file.name), 'the issue list is named after the project', file && file.name);
		assert(file && /^text\/csv/.test(file.type) && file.text.charCodeAt(0) === 0xFEFF, 'the file is CSV with a byte order mark');
		const rows = csvRecords(file.text);
		const header = rows[0];
		const records = rows.slice(1).map(row => Object.fromEntries(header.map((label, i) => [label, row[i]])));
		assert(records.length === 3, 'one row per failing check and per finding', String(records.length));
		assert(records.map(r => r['Issue ID']).join(',') === 'q-p1-alttext-exists,q-p2-keyboard-access,101', 'checks come in report order, then findings by id');
		const image = records[0];
		assert(image.Type === 'Manual check' && image.Status === 'Open', 'a failing check is an open manual check');
		assert(image.Title === 'The hero image has no text alternative.', 'the title is the first sentence of what was observed', image.Title);
		assert(image['WCAG criteria'] === '1.1.1 Non-text Content' && image['WCAG level'] === 'A', 'the check carries its criterion and level', `${image['WCAG criteria']} / ${image['WCAG level']}`);
		assert(image['Report section'] === areaLabel('area-1-images') && image.Pages === 'Home' && image['Page URLs'] === 'https://example.invalid/', 'the check carries its area, page and address');
		assert(image.Component === 'hero image' && image['User impact'].startsWith('Screen reader users'), 'the check carries its component and impact');
		assert(image.Recommendation === 'Give the hero image a text alternative' && image.Screenshots === '1', 'the check carries its recommendation and screenshot count');
		const keyboard = records[1];
		assert(keyboard.Title.startsWith("'="), 'a title a spreadsheet would read as a formula is neutralised', keyboard.Title);
		assert(keyboard.Browsers === 'Firefox' && keyboard.Recommendation === 'Fix the keyboard access to the filter chips', 'an attached follow-up action becomes the recommendation');
		const finding = records[2];
		assert(finding.Type === 'Automated finding' && finding.Severity === 'Serious' && finding.Tool === 'axe DevTools', 'a finding carries its type, severity and tool', `${finding.Type}/${finding.Severity}/${finding.Tool}`);
		assert(finding['WCAG criteria'].startsWith('1.4.3') && finding['WCAG level'] === 'AA', 'a finding carries its criterion and level', `${finding['WCAG criteria']} / ${finding['WCAG level']}`);
		assert(finding.Title === 'Element has insufficient colour contrast.' && finding.Description.includes('search button'), 'a finding is titled by its first sentence and keeps its description');
		assert(finding.Recommendation === 'Darken the search button text' && finding.Screenshots === '1' && finding['Page URLs'] === 'https://example.invalid/search', 'a finding carries its recommendation, screenshots and address');
		assert(sessionMessage(window).includes(WorkbenchCopy.reportExports.csvSaved({ total: 3, failedChecks: 2, automated: 1, logged: 0 })), 'the confirmation counts the rows by kind and names the next step', sessionMessage(window));
		close();
	}

	{
		const audit = inventedAudit('twelve-area');
		const earlierPass = 'Invented earlier error identification evidence.';
		audit.checklist['q-p2-error-identification'] = { answer: 'yes', passResult: earlierPass };
		audit.retest = {
			copiedAnswers: Object.keys(audit.checklist),
			baseIssues: ReportDocument.retestIssueSnapshot(audit),
			recheckedIssues: { checks: ['q-p2-keyboard-access'] },
		};
		const { document, downloads, close } = boot(audit);
		document.getElementById('export-html-report-btn').click();
		await settle();
		const report = parse(downloads.find(file => /\.html$/.test(file.name)).text);
		const warning = REPORT_COPY.not_checked_again;
		const summary = [...report.querySelectorAll('tr')].find(row => row.textContent.includes('3.3.1'));
		assert(summary?.textContent.includes(warning) && !report.body.textContent.includes(earlierPass),
			'the HTML report gives the copied pass no passing outcome or current evidence');
		document.getElementById('export-issue-csv-btn').click();
		await settle();
		const [header, ...rows] = csvRecords(downloads.find(file => /\.csv$/.test(file.name)).text);
		const status = header.indexOf('Status');
		assert(rows.length === 3 && rows[0][status].includes(warning) && !rows[1][status].includes(warning)
			&& rows[2][status].includes(warning),
			'the CSV marks the carried check and finding and keeps the confirmed check open on current evidence');
		close();
	}

	console.log('Nothing to list');
	{
		const audit = inventedAudit('twelve-area', { findings: [], checklist: {} });
		const { window, document, downloads, close } = boot(audit);
		document.getElementById('export-issue-csv-btn').click();
		await settle();
		assert(!downloads.length, 'no file is saved');
		assert(sessionMessage(window).includes(WorkbenchCopy.reportExports.csvNoIssues), 'the message says why', sessionMessage(window));
		close();
	}

	// jsdom gives a file:// page no storage to boot an audit from, so the
	// file:// case is proved by what the exports need: no Python runtime, no
	// generator module and no network.
	console.log('No Python, no generator and no network, as in a file:// copy');
	{
		const source = fs.readFileSync(path.join(ROOT, 'app', 'report-exports.js'), 'utf8');
		assert(!/\bfetch\s*\(|XMLHttpRequest|import\s*\(|loadPyodide|WorkbenchGenerate/.test(source), 'report-exports.js reaches for nothing outside the page');
		const { window, document, downloads, close } = boot(inventedAudit('twelve-area'));
		let networkCalls = 0;
		const printed = [];
		window.open = () => {
			const tab = { opener: window, closed: false, focus() {}, print() { printed.push('print'); },
				document: { images: [], open() {}, close() {}, write() { printed.push(tab.opener); } } };
			return tab;
		};
		document.getElementById('export-pdf-btn').click();
		await settle();
		assert(printed.length === 2 && printed[0] === null && printed[1] === 'print', 'the print tab loses its link to the Workbench before the report is written');
		window.fetch = () => { networkCalls += 1; return Promise.reject(new Error('network used')); };
		delete window.WorkbenchGenerate;
		delete window.loadPyodide;
		document.getElementById('generate-report-btn')?.remove();
		document.getElementById('export-html-report-btn').click();
		document.getElementById('export-issue-csv-btn').click();
		await settle();
		assert(downloads.some(d => /\.html$/.test(d.name)) && downloads.some(d => /\.csv$/.test(d.name)) && !networkCalls, 'both downloads complete without them');
		close();
	}

	if (failures) {
		console.error(`\n${failures} check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll Workbench report export checks passed.');
	process.exit(0);
}

main();
