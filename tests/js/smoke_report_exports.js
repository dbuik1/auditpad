// Focused smoke test for report-exports.js, the HTML report page and the CSV
// issue list, on invented fixtures.
// Proves: the HTML report is one self-contained page – a language, a title,
// one h1, a main landmark, a labelled contents list, sections labelled by
// their h2, no heading level skipped, every image with alternative text,
// tables with a caption and scoped header cells, no script, print and dark
// styles, and light and dark colour tokens that meet 4.5:1; the vendored axe
// engine finds no violation in it; auditor text is escaped and an unsafe
// image source or link address is dropped; and the CSV quotes every field
// per RFC 4180, separates records with CRLF, starts with a byte order mark,
// keeps line breaks inside a quoted field, and prefixes an apostrophe to any
// cell a spreadsheet would read as a formula.
//
// Run: node tests/js/smoke_report_exports.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const Exports = require(path.join(ROOT, 'app', 'report-exports.js'));
const ReportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const { orderedIn } = require('./helpers/ordering.js');

let failures = 0;
function assert(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}

// A one-pixel PNG: an invented screenshot.
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const model = {
	title: 'Example Service <beta>',
	titleHref: 'https://example.invalid/',
	subtitle: 'Accessibility Evaluation',
	bylines: ['Alex Tester', 'Example Team', 'March 2026'],
	altFormatLead: 'To ask for this report in another format, contact ',
	altFormatParts: [{ text: 'Alex Tester' }, { text: ' by email ' }, { text: 'alex@example.invalid', href: 'mailto:alex@example.invalid' }],
	contentsLabel: 'Contents',
	sections: [
		{ heading: 'Executive summary', blocks: [{ type: 'paragraph', lines: ['First line', 'Second <line>'] }] },
		{
			heading: 'Detailed findings',
			blocks: [
				{ type: 'heading', level: 3, text: '1. Images' },
				// Asks for h6 under an h3: drawn as h4.
				{ type: 'heading', level: 6, text: 'Deep prompt' },
				{ type: 'paragraph', text: 'Found on <script>alert(1)</script> Home.' },
				{ type: 'figure', src: PIXEL, alt: 'Invented screenshot of the home page', caption: 'Screenshot 1' },
				{ type: 'figure', src: 'javascript:alert(1)', alt: 'Dropped' },
				{ type: 'figure', src: PIXEL, alt: '', caption: '' },
				{
					type: 'list',
					items: [{
						parts: [{ text: 'Home', strong: true }],
						items: [{ text: 'Missing alternative text', items: [{ parts: [{ text: '1.1.1 – Non-text Content', href: 'https://www.w3.org/TR/WCAG22/#non-text-content' }] }] }],
					}],
				},
				{ type: 'paragraph', parts: [{ text: 'Unsafe ' }, { text: 'link', href: 'javascript:alert(1)' }] },
			],
		},
		{
			heading: 'Conformance summary',
			blocks: [{ type: 'table', caption: 'Outcome per criterion', columns: ['Success criterion', 'Outcome'], rows: [['1.1.1 Non-text Content', ['Fail']], ['1.2.1 Audio-only', ['Not tested', 'Reason: No media.']]] }],
		},
		{ heading: '', blocks: [{ type: 'paragraph', text: 'A section with no heading is left out.' }] },
	],
};

const html = Exports.buildReportPage(model);
const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
const doc = dom.window.document;

console.log('HTML report structure');
assert(html.startsWith('<!DOCTYPE html>'), 'the page starts with a doctype');
assert(doc.documentElement.getAttribute('lang') === 'en-GB', 'the page declares British English');
assert(doc.title === 'Example Service <beta> – Accessibility Evaluation', 'the title names the project and the report', doc.title);
assert(doc.querySelector('meta[charset="utf-8"]') && doc.querySelector('meta[name="viewport"]'), 'the page sets its character set and viewport');
assert(doc.querySelectorAll('h1').length === 1 && doc.querySelector('h1').textContent === 'Example Service <beta>', 'there is exactly one h1, carrying the project title as text');
assert(doc.querySelector('h1 a')?.getAttribute('href') === 'https://example.invalid/', 'the title links to the project address');
assert(doc.querySelectorAll('main').length === 1, 'there is one main landmark');
assert(doc.querySelector('main > header'), 'the title block sits in a header inside main');
const nav = doc.querySelector('nav[aria-labelledby]');
assert(nav && doc.getElementById(nav.getAttribute('aria-labelledby'))?.textContent === 'Contents', 'the contents list is a navigation region named Contents');
const sections = [...doc.querySelectorAll('main > section')];
assert(sections.length === 3, 'a section with no heading is left out', String(sections.length));
assert(sections.every(section => {
	const heading = doc.getElementById(section.getAttribute('aria-labelledby'));
	return heading && heading.tagName === 'H2' && section.contains(heading);
}), 'each section is labelled by its own h2');
assert([...nav.querySelectorAll('a')].map(a => a.getAttribute('href')).every(href => doc.querySelector(href)), 'every contents link reaches its section');
const levels = [...doc.querySelectorAll('h1, h2, h3, h4, h5, h6')].map(h => Number(h.tagName[1]));
assert(levels.every((level, index) => index === 0 || level <= levels[index - 1] + 1), 'no heading level is skipped', levels.join(','));
assert([...doc.querySelectorAll('h4')].some(h => h.textContent === 'Deep prompt'), 'a heading asked for too deep is drawn one level below its parent');
const images = [...doc.querySelectorAll('img')];
assert(images.length === 2, 'the unsafe image source is dropped', String(images.length));
assert(images.every(img => (img.getAttribute('alt') || '').trim()), 'every image carries alternative text');
assert(images.every(img => img.getAttribute('src').startsWith('data:image/')), 'every image is embedded as a data URL');
assert(!!images[1].getAttribute('alt')?.trim() && !images[1].closest('figure').querySelector('figcaption'), 'a figure with no alt or caption gets a fallback alt and no empty caption');
const table = doc.querySelector('table');
assert(table?.querySelector('caption')?.textContent === 'Outcome per criterion', 'the table has a caption');
assert([...table.querySelectorAll('thead th')].every(th => th.getAttribute('scope') === 'col'), 'column headers are scoped to their columns');
assert([...table.querySelectorAll('tbody tr')].every(tr => tr.firstElementChild.tagName === 'TH' && tr.firstElementChild.getAttribute('scope') === 'row'), 'each row is headed by its criterion');
assert(table.querySelectorAll('tbody tr')[1].querySelector('td').innerHTML === 'Not tested<br>Reason: No media.', 'a cell of several lines keeps them on separate lines');
assert(!doc.querySelector('script') && !/<script/i.test(html), 'the page carries no script, and auditor text cannot add one');
assert(doc.body.textContent.includes('Found on <script>alert(1)</script> Home.'), 'auditor text is shown as text');
assert(doc.querySelector('section p').innerHTML === 'First line<br>Second &lt;line&gt;', 'a paragraph given as lines keeps its line breaks and escapes each line');
assert(![...doc.querySelectorAll('a')].some(a => /^javascript:/i.test(a.getAttribute('href') || '')), 'an unsafe link address is dropped');
assert(doc.querySelector('.report-alt-format a[href="mailto:alex@example.invalid"]'), 'the alternative-format contact email is a mailto link');
assert(![...doc.querySelectorAll('a')].some(a => a.hasAttribute('target')), 'no link opens a new window');
const style = doc.querySelector('style')?.textContent || '';
assert(/@media print/.test(style) && /@media \(prefers-color-scheme: dark\)/.test(style), 'the page carries print and dark styles');
assert(!doc.querySelector('link[rel="stylesheet"]') && !/\bsrc="https?:/.test(html), 'nothing loads from outside the file');

// Colour tokens: body text, muted text and links against the background in
// each theme, and print.
const channel = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
const luminance = hex => { const n = parseInt(hex.slice(1), 16); return 0.2126 * channel(n >> 16 & 255) + 0.7152 * channel(n >> 8 & 255) + 0.0722 * channel(n & 255); };
const ratio = (a, b) => { const la = luminance(a); const lb = luminance(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
function tokens(block) {
	const out = {};
	for (const match of block.matchAll(/--report-([a-z]+):\s*(#[0-9a-f]{6})/gi)) out[match[1]] = match[2];
	return out;
}
const light = tokens(style.split('@media')[0]);
const dark = tokens(style.slice(style.indexOf('prefers-color-scheme: dark')));
for (const [name, set] of [['light', light], ['dark', dark]]) {
	for (const key of ['text', 'muted', 'link']) {
		assert(ratio(set[key], set.background) >= 4.5, `${name} ${key} colour meets 4.5:1 against the background`, `${set[key]} on ${set.background}`);
		assert(ratio(set[key], set.head) >= 4.5 || key !== 'text', `${name} header-cell text meets 4.5:1`, `${set[key]} on ${set.head}`);
	}
	assert(ratio(set.border, set.background) >= 3, `${name} table borders meet 3:1`, `${set.border} on ${set.background}`);
}

console.log('HTML report under axe');
async function runAxe() {
	const axeDom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
	axeDom.window.eval(fs.readFileSync(path.join(ROOT, 'extension', 'vendor', 'axe.min.js'), 'utf8'));
	// jsdom paints nothing, so contrast is measured from the tokens above.
	const result = await axeDom.window.axe.run(axeDom.window.document, {
		runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
		rules: { 'color-contrast': { enabled: false } },
	});
	assert(result.violations.length === 0, 'axe reports no violation', JSON.stringify(result.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target.join(' ')) }))));
	assert(result.passes.some(p => p.id === 'image-alt') && result.passes.some(p => p.id === 'html-has-lang'), 'axe checked the images and the page language');
}

console.log('Report text, from the report composer');
// The page holds no wording of its own: the month, the contact line and the
// alternative-format contacts come from report-document.js, as Word's do.
const composed = details => ReportDocument.createComposer({ projectDetails: details }, { images: 'sources', now: new Date(2025, 10, 2) });
assert(composed({ 'audit-date': '2026-03-14' }).dates.reportMonth === 'March 2026', 'a stored date gives its month');
assert(composed({}).dates.reportMonth === 'November 2025', 'no stored date falls back to the given date');
const fallbackContact = composed({}).contactLine;
assert(fallbackContact.trim() !== '', 'no contact names the project team');
const emailOnly = composed({ contacts: [{ name: 'Sam', phone: '0100', email: 's@example.invalid', methods: ['email'] }] }).contactLine;
assert(orderedIn(emailOnly, 'Sam', 's@example.invalid') && !emailOnly.includes('0100'), 'the contact line honours the ticked methods', emailOnly);
assert(composed({}).altFormatRuns.map(run => run.text).join('') === `${fallbackContact}.`, 'the alternative-format sentence falls back to the project team');
const twoContacts = composed({ contacts: [
	{ name: 'Sam', phone: '0100', email: 's@example.invalid', methods: ['phone', 'email'] },
	{ name: 'Ola', email: 'o@example.invalid', other: 'Post room', methods: ['email', 'post'] },
] }).altFormatRuns.map(run => run.text).join('');
assert(orderedIn(twoContacts, 'Sam', '0100', 's@example.invalid', 'Ola', 'o@example.invalid', 'Post room') && twoContacts.endsWith('Post room.'),
	'the alternative-format sentence names each contact with its own methods and ends with a full stop', twoContacts);
const page = Exports.buildReportPage(ReportDocument.reportModel({ projectDetails: { 'project-title': 'Example Service' } }, { now: new Date(2025, 10, 2) }));
const pageDoc = new JSDOM(page, { virtualConsole: new VirtualConsole() }).window.document;
const contactLines = Array.from(pageDoc.querySelectorAll('p')).filter(line => line.textContent.startsWith(ReportDocument.REPORT_COPY.reading_contact));
assert(contactLines.length === 1 && contactLines[0].textContent.endsWith(`${fallbackContact}.`), 'one sentence says who to contact, as in the Word report');
const contentsList = pageDoc.querySelector('nav');
assert(['Executive summary', 'Document control'].every(name => Array.from(pageDoc.querySelectorAll('section > h2')).some(heading => heading.textContent === name
	&& heading.compareDocumentPosition(contentsList) & 4)), 'the summary and document control come before the contents, as in the Word report');
assert(pageDoc.title === `Example Service – ${ReportDocument.REPORT_TEXT.subtitle}`, 'the page title carries the template subtitle', pageDoc.title);

console.log('CSV issue list');
assert(Exports.csvField('plain') === '"plain"', 'every field is quoted');
assert(Exports.csvField('say "hi"') === '"say ""hi"""', 'a quote inside a field is doubled');
assert(Exports.csvField('a, b') === '"a, b"', 'a comma stays inside the quoted field');
assert(Exports.csvField('one\r\ntwo') === '"one\ntwo"', 'a line break inside a field is kept, as a single newline');
assert(Exports.csvField(null) === '""' && Exports.csvField(undefined) === '""', 'an empty value is an empty quoted field');
assert(Exports.csvField(0) === '"0"' && Exports.csvField(12) === '"12"', 'a number is written as text');
assert(Exports.csvField(['Home', 'Search']) === '"Home; Search"', 'a list is joined with semicolons');
for (const [input, expected, label] of [
	['=SUM(A1:A2)', `"'=SUM(A1:A2)"`, 'an equals sign'],
	['+44 20 0000 0000', `"'+44 20 0000 0000"`, 'a plus sign'],
	['-1', `"'-1"`, 'a minus sign'],
	['@cmd', `"'@cmd"`, 'an at sign'],
	['  =1+1', `"'  =1+1"`, 'leading space before an equals sign'],
	['\t=1+1', `"'\t=1+1"`, 'a leading tab'],
	['\r=1+1', `"'\n=1+1"`, 'a leading carriage return'],
	['=HYPERLINK("https://example.invalid","x")', `"'=HYPERLINK(""https://example.invalid"",""x"")"`, 'a formula carrying quotes'],
]) {
	assert(Exports.csvField(input) === expected, `a cell opening with ${label} is prefixed with an apostrophe`, Exports.csvField(input));
}
assert(Exports.csvField('Total = 3') === '"Total = 3"' && Exports.csvField('e-mail') === '"e-mail"', 'a formula character later in the text is left alone');

const csv = Exports.buildIssueCsv([
	{ id: 7, type: 'Automated finding', title: '=cmd|"/c calc"!A1', criteria: ['1.1.1 Non-text Content', '1.4.3 Contrast (Minimum)'], description: 'Line one\nLine two', screenshots: 2 },
	{ id: 'q-example', type: 'Manual check', title: 'Plain title' },
]);
assert(csv.charCodeAt(0) === 0xFEFF, 'the file starts with a UTF-8 byte order mark');
assert(Buffer.from(csv, 'utf8').subarray(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF])), 'the mark encodes as EF BB BF');
assert(csv.endsWith('\r\n'), 'the last record ends with CRLF');
const body = csv.slice(1);
// Split on CRLF only: a newline inside a quoted field is not a record break.
const records = body.split('\r\n').filter(Boolean);
assert(records.length === 3, 'a header and one record per issue', String(records.length));
const header = records[0].split(',').map(cell => cell.replace(/^"|"$/g, ''));
assert(JSON.stringify(header) === JSON.stringify(Exports.ISSUE_COLUMNS.map(c => c.label)), 'the header row lists the stable columns in order', header.join('|'));
assert(header[0] === 'Issue ID' && header.includes('WCAG criteria') && header.includes('WCAG level') && header.includes('Recommendation') && header.includes('Screenshots'), 'the columns include the identifier, criteria, level, recommendation and screenshots');
assert(records[1].startsWith('"7","Automated finding","\'=cmd|""/c calc""!A1"'), 'a formula title is neutralised and its quotes doubled', records[1].slice(0, 60));
assert(records[1].includes('"1.1.1 Non-text Content; 1.4.3 Contrast (Minimum)"'), 'several criteria share one cell');
assert(records[1].includes('"Line one\nLine two"'), 'a multi-line description stays in one quoted field');
assert(records[2].split('","').length === Exports.ISSUE_COLUMNS.length, 'a record with missing fields still has every column');
assert(!/\r(?!\n)/.test(body), 'no bare carriage return appears');

runAxe().then(() => {
	if (failures) {
		console.error(`\n${failures} check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll report export checks passed.');
	process.exit(0);
});
