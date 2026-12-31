// why-test: logic – Find matches tools by name and criterion number
'use strict';

/* Focused smoke for Find's index (extension/shared/find-index.js).
   Run with: node extension/tests/smoke_find_index.js

   What is pinned:
   - a criterion number finds every entry that serves it – "1.4.10" finds
     the 320 px scan, the reflow walkthrough and the window action – and
     matches whole segments only, so "1.4.1" never finds 1.4.10;
   - a name is found by the words it starts with, in any case and order;
   - a tool whose checks the question packs removed is set aside: out of
     the audit's tools, listed in its own group, and still found by name
     and by criterion number;
   - the tools one checklist sets aside are read from that checklist's own
     checks and sub-questions, not from the active question set;
   - with nothing typed Find lists tools only, and a query that matches
     nothing gives no groups.

   Standalone, no test framework – asserts and exits explicitly. */

const path = require('path');

const ROOT = path.join(__dirname, '..');
const ScannerFind = require(path.join(ROOT, 'shared', 'find-index.js'));
const ScannerHelpers = require(path.join(ROOT, 'shared', 'helpers.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

// The scan and command entries the panel builds from its own controls.
const PANEL_ENTRIES = [
	{ id: 'scan:reflow', kind: 'scan', name: 'Scan at 320 px wide', criteria: ['1.4.10'], group: 'audit' },
	{ id: 'scan:page', kind: 'scan', name: 'Scan this page', criteria: [], group: 'audit' },
	{ id: 'command:window', kind: 'command', name: 'Open in a window', criteria: ['1.4.10'], group: 'commands' },
	{ id: 'command:export', kind: 'command', name: 'Export as JSON', criteria: [], group: 'commands' },
	{ id: 'setting:theme', kind: 'setting', name: 'Theme', criteria: [], group: 'settings' },
];

function indexFor(isActiveQuestion) {
	return ScannerFind.toolEntries(ScannerHelpers.HELPERS, ScannerHelpers.HELPER_ORDER, isActiveQuestion).concat(PANEL_ENTRIES);
}

// A tool's name as the helper registry titles it.
const toolName = id => ScannerHelpers.HELPERS[id].title;
const names = groups => groups.flatMap(result => result.entries.map(entry => entry.name));
const groupOf = (groups, name) => (groups.find(result => result.entries.some(entry => entry.name === name)) || {}).group;

// ---- By criterion number ------------------------------------------------------

{
	const index = indexFor(() => true);
	const found = names(ScannerFind.search(index, '1.4.10'));
	check('"1.4.10" finds the 320 px scan, the reflow walkthrough and the window action',
		found.includes('Scan at 320 px wide') && found.includes(toolName('reflow320')) && found.includes('Open in a window'), found.join(', '));
	check('"1.4.10" finds nothing that does not serve 1.4.10', found.length === 3, found.join(', '));
	check('the window action is a command, the scan and the walkthrough are tools in this audit',
		groupOf(ScannerFind.search(index, '1.4.10'), 'Open in a window') === 'commands'
		&& groupOf(ScannerFind.search(index, '1.4.10'), toolName('reflow320')) === 'audit'
		&& groupOf(ScannerFind.search(index, '1.4.10'), 'Scan at 320 px wide') === 'audit');

	const colour = names(ScannerFind.search(index, '1.4.1'));
	check('"1.4.1" matches whole segments: no 1.4.10, 1.4.11 or 1.4.12 tool', colour.length === 0, colour.join(', '));

	const focusOrder = names(ScannerFind.search(index, '2.4.3'));
	check('"2.4.3" finds both tools that serve focus order',
		focusOrder.length === 2 && focusOrder.includes(toolName('tabStops')) && focusOrder.includes(toolName('dialog')), focusOrder.join(', '));

	const nonText = names(ScannerFind.search(index, '1.4.11'));
	check('"1.4.11" finds the contrast eyedropper', nonText.length === 1 && nonText[0] === toolName('contrastEyedropper'), nonText.join(', '));

	const principle = names(ScannerFind.search(index, '1.4.'));
	check('a closing dot reads as the number before it: "1.4." finds every 1.4 tool',
		[toolName('textSpacing'), toolName('reflow320'), toolName('contrastEyedropper'), toolName('hoverContent'), toolName('media'), 'Scan at 320 px wide', 'Open in a window']
			.every(name => principle.includes(name)), principle.join(', '));
}

// ---- By name ------------------------------------------------------------------

{
	const index = indexFor(() => true);
	check('a word finds the tool it names', names(ScannerFind.search(index, 'reflow')).includes(toolName('reflow320')));
	const tabStops = names(ScannerFind.search(index, 'STOP tab'));
	check('words match in any case and order, at the start of a word',
		tabStops.length === 1 && tabStops[0] === toolName('tabStops'), tabStops.join(', '));
	check('a word is matched from its start, never from its middle', names(ScannerFind.search(index, 'flow')).length === 0);
	check('a number in a name is found as typed', names(ScannerFind.search(index, '320')).includes('Scan at 320 px wide'));
	check('settings are found by name', groupOf(ScannerFind.search(index, 'theme'), 'Theme') === 'settings');
	check('a query that matches nothing gives no groups', ScannerFind.search(index, 'zebra crossing').length === 0);
}

// ---- Set-aside tools ----------------------------------------------------------

{
	const MEDIA_CHECKS = ['q-p5-captions', 'q-p5-audio-description', 'q-p5-transcript', 'q-p5-audio-control'];
	const index = indexFor(id => !MEDIA_CHECKS.includes(id));
	const empty = ScannerFind.search(index, '');
	check('with nothing typed Find lists tools only: this audit\'s, then the set-aside ones',
		empty.map(result => result.group).join(',') === 'audit,setAside', empty.map(result => result.group).join(','));
	check('a pack that drops the four media checks sets Audio and video aside',
		groupOf(empty, toolName('media')) === 'setAside' && empty[1].entries.length === 1);
	check('the tools whose checks remain stay in this audit', groupOf(empty, toolName('contrastEyedropper')) === 'audit');
	check('a set-aside tool is still found by criterion number', groupOf(ScannerFind.search(index, '1.2.2'), toolName('media')) === 'setAside');
	check('a set-aside tool is still found by name', groupOf(ScannerFind.search(index, 'audio'), toolName('media')) === 'setAside');
	const keepsOne = indexFor(id => id === 'q-p5-transcript');
	check('a tool keeps its place while any one of its checks remains',
		groupOf(ScannerFind.search(keepsOne, 'audio'), toolName('media')) === 'audit');
}

// ---- The tools one checklist sets aside -------------------------------------

{
	const helpers = ScannerHelpers.HELPERS;
	const order = ScannerHelpers.HELPER_ORDER;
	const checklist = {
		media: [{ id: 'q-p5-transcript' }],
		other: [{ id: 'q-p1-contrast-text', subQuestion: { id: 'q-p5-captions' } }],
	};
	const keep = ids => ({ section: ids.map(id => ({ id })) });
	const toolNames = config => ScannerFind.setAsideTools(helpers, order, config).map(entry => entry.name);
	check('a checklist keeping one media check sets no media tool aside', !toolNames(checklist).includes(toolName('media')));
	check('a check kept only as a sub-question still counts as kept',
		!toolNames({ other: [{ id: 'q-p1-x', subQuestion: { id: 'q-p5-audio-control' } }] }).includes(toolName('media')));
	check('a checklist with none of the media checks sets Audio and video aside',
		toolNames(keep(['q-p1-contrast-text'])).includes(toolName('media')));
	check('only set-aside tools are returned',
		ScannerFind.setAsideTools(helpers, order, keep([])).every(entry => entry.group === 'setAside'));
}

console.log(failures ? `\nFAILED (${failures})` : '\nFind index checks passed');
process.exit(failures ? 1 : 0);
