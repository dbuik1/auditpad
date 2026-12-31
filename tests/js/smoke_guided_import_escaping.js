// Focused smoke — imported audit text never becomes markup.
// An audit arrives from someone else: a colleague's JSON, or a reviewer's
// Word draft converted by report-kit/word_report_to_json.py. Every string
// in it is text the auditor typed somewhere else, so no renderer may treat
// it as HTML — the Workbench origin holds the whole audit and the
// remembered AI key, and a single event-handler attribute reaches both.
// This smoke seeds a stored audit whose project details, checklist notes
// and logged elements all carry attribute- and tag-breakout payloads,
// then drives guided mode through every stage and linear mode alongside,
// and fails if any injected element, any event-handler attribute or any
// script-scheme link appears.
//
// Run: node tests/js/smoke_guided_import_escaping.js   (requires jsdom)
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { bootWorkbench, ROOT } = require('./helpers/boot-workbench');
const { functionSource } = require('./helpers/source-text.js');

const SCRIPT = path.join(ROOT, 'app', 'script.js');

let failures = 0;
function check(condition, message) {
	if (condition) console.log('  OK ' + message);
	else { console.error('  FAIL ' + message); failures++; }
}

// Obviously synthetic payloads. Each carries a marker id so a rendered
// element is unambiguous, and a handler attribute that sets a flag rather
// than doing anything: a smoke proves the escaping, it does not need a
// working exploit.
const ATTRIBUTE_BREAKOUT = 'Sample Audit" autofocus onfocus="window.escapeSmokeFired = true';
function tagBreakout(marker) {
	return `</textarea><span id="${marker}">seed</span><img src="x" onerror="window.escapeSmokeFired = true">`;
}
const MARKERS = [
	'escape-smoke-title', 'escape-smoke-url', 'escape-smoke-summary',
	'escape-smoke-tester', 'escape-smoke-department', 'escape-smoke-ios',
	'escape-smoke-android', 'escape-smoke-note', 'escape-smoke-final',
	'escape-smoke-element',
];

const storedAudit = {
	projectDetails: {
		'project-title': ATTRIBUTE_BREAKOUT,
		'project-url': `https://example.invalid/" onmouseover="window.escapeSmokeFired = true`,
		'project-summary': tagBreakout('escape-smoke-summary'),
		'tester-name': `Sample Tester" onfocus="window.escapeSmokeFired = true`,
		'tester-department': `Sample Team" onblur="window.escapeSmokeFired = true`,
		'ios-device': `Sample Phone" onclick="window.escapeSmokeFired = true`,
		'android-device': `Sample Tablet" onclick="window.escapeSmokeFired = true`,
		browsers: ['Chrome'],
		browserVersions: { Chrome: '125' },
	},
	samplePages: [],
	findings: [],
	elementLog: [{
		type: 'Tooltip',
		name: '<span id="escape-smoke-element">seed</span>',
		url: 'javascript:window.escapeSmokeFired = true',
	}],
	checklist: {
		'q-p2-tooltips': { answer: 'no', details: tagBreakout('escape-smoke-note') },
		's-summary-text': { details: tagBreakout('escape-smoke-final') },
	},
	preferences: { guidedReportDetail: true },
};

const { window, document, close } = bootWorkbench({
	beforeScripts(win) {
		win.escapeSmokeFired = false;
		win.localStorage.setItem('a11yAuditData', JSON.stringify(storedAudit));
	},
});

const click = el => el && el.dispatchEvent(new window.Event('click', { bubbles: true }));

// Every marker id and every handler attribute seen at any point in the
// walk, so a payload that renders on one stage and is replaced by the next
// still fails the smoke.
const injected = new Set();
const handlers = new Set();
const scriptLinks = new Set();

function inspect() {
	MARKERS.forEach(marker => { if (document.getElementById(marker)) injected.add(marker); });
	document.querySelectorAll('*').forEach(el => {
		Array.from(el.attributes || []).forEach(attr => {
			if (/^on/i.test(attr.name)) handlers.add(`${el.tagName.toLowerCase()}[${attr.name}]`);
		});
		const href = el.getAttribute && el.getAttribute('href');
		if (href && /^\s*javascript:/i.test(href)) scriptLinks.add(href.slice(0, 40));
	});
}

console.log('Imported audit text in the rendered Workbench');

// ---- linear mode ----
inspect();
check(!!document.querySelector('[data-question-id="q-p2-tooltips"]'),
	'the linear checklist renders with the seeded audit loaded');

// The logged-element list has no slot on the current checklist, so its
// escaping cannot be driven from the page. Pin it at the source instead:
// a name is text and a URL is followable only when its scheme is.
const renderer = functionSource('renderLoggedElements');
check(renderer.includes('escapeHtml(el.name)') || renderer.includes('escapeHtml(el.name'),
	'the logged-element renderer escapes the element name');
check(renderer.includes('safeLinkHref(el.url)'),
	'the logged-element renderer passes the element URL through the scheme allow-list');

// ---- guided mode: project details, then every stage ----
click(document.getElementById('tab-guided'));
inspect();
const title = document.getElementById('g-project-title');
check(!!title, 'guided mode renders the project details card');
check(title && title.value === storedAudit.projectDetails['project-title'],
	'the project title round-trips into the field value, quotes and all');

const chips = Array.from(document.querySelectorAll('.phase-chip'));
check(chips.length > 0, 'guided mode offers its stage chips');
chips.forEach(chip => {
	click(chip);
	inspect();
	for (let step = 0; step < 80; step++) {
		const next = document.getElementById('guided-next');
		if (!next || next.disabled) break;
		click(next);
		inspect();
	}
});

const summaryField = document.getElementById('g-s-summary-text');
if (summaryField) {
	check(summaryField.value === storedAudit.checklist['s-summary-text'].details,
		'the stored summary text round-trips into the textarea value');
}

check(injected.size === 0,
	`no seeded payload became an element (saw: ${[...injected].join(', ') || 'none'})`);
check(handlers.size === 0,
	`no event-handler attribute reached the document (saw: ${[...handlers].join(', ') || 'none'})`);
check(scriptLinks.size === 0,
	`no script-scheme link reached the document (saw: ${[...scriptLinks].join(', ') || 'none'})`);
check(window.escapeSmokeFired === false, 'no seeded handler ran');

close();
if (failures) {
	console.error(`\n${failures} imported-text escaping check(s) failed.`);
	process.exit(1);
}
console.log('\nAll imported-text escaping checks passed.');
process.exit(0);
