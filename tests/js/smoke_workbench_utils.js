/* Smoke test — workbench-utils.js, the Workbench's shared pure-utilities
   module (first extraction from the script.js monolith). Drives the module
   directly in Node: HTML escaping, the safe-image validator (the stored-XSS
   guard), the page-scope selection rules (Site-wide derivation), and the
   contact email/phone validation messages.
   Run: node tests/js/smoke_workbench_utils.js */
'use strict';

const path = require('path');
const WorkbenchUtils = require(path.join(__dirname, '..', '..', 'app', 'workbench-utils.js'));
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));

let failures = 0;
function check(label, condition) {
	if (condition) { console.log(`PASS: ${label}`); }
	else { failures += 1; console.error(`FAIL: ${label}`); }
}

// ---- escapeHtml ----

check('escapeHtml escapes all five HTML-significant characters',
	WorkbenchUtils.escapeHtml(`<a href="x" title='y'>&z</a>`) === '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;z&lt;/a&gt;');
check('escapeHtml turns null/undefined into the empty string',
	WorkbenchUtils.escapeHtml(null) === '' && WorkbenchUtils.escapeHtml(undefined) === '');

// ---- safeImageSrc (stored-XSS guard) ----

check('a well-formed PNG data URL passes', WorkbenchUtils.safeImageSrc('data:image/png;base64,iVBORw0KGgo=') === 'data:image/png;base64,iVBORw0KGgo=');
check('a well-formed JPEG data URL passes (compressed evidence format)', WorkbenchUtils.safeImageSrc('data:image/jpeg;base64,/9j/4AAQ') === 'data:image/jpeg;base64,/9j/4AAQ');
check('an attribute-breakout payload is rejected whole',
	WorkbenchUtils.safeImageSrc('data:image/png;base64,AAA" onerror="alert(1)') === '');
check('a non-image data URL is rejected', WorkbenchUtils.safeImageSrc('data:text/html;base64,PGI+') === '');
check('an http URL is rejected (evidence is data URLs only)', WorkbenchUtils.safeImageSrc('https://example.test/x.png') === '');
check('surrounding whitespace is trimmed before validation', WorkbenchUtils.safeImageSrc('  data:image/png;base64,AAAA  ') === 'data:image/png;base64,AAAA');
check('the import image cap is a sane number', WorkbenchUtils.MAX_IMPORT_IMAGE_CHARS === 12 * 1024 * 1024);

// ---- normalisePageSelection (Site-wide derivation) ----

const SAMPLE = ['p1', 'p2', 'p3'];

check('unknown page ids are dropped and order is preserved',
	JSON.stringify(WorkbenchUtils.normalisePageSelection(['p2', 'ghost', 'p1'], SAMPLE)) === '["p2","p1"]');
check('duplicate selections collapse to one',
	JSON.stringify(WorkbenchUtils.normalisePageSelection(['p1', 'p1', 'p2'], SAMPLE)) === '["p1","p2"]');
check('Site-wide is exclusive — it collapses the whole selection',
	JSON.stringify(WorkbenchUtils.normalisePageSelection(['p1', 'site-wide', 'p2'], SAMPLE)) === '["site-wide"]');
check('without convertAll, selecting every sample page stays individual (the export rule)',
	JSON.stringify(WorkbenchUtils.normalisePageSelection(['p1', 'p2', 'p3'], SAMPLE)) === '["p1","p2","p3"]');
check('with convertAll, selecting every sample page folds to Site-wide (report labelling)',
	JSON.stringify(WorkbenchUtils.normalisePageSelection(['p3', 'p1', 'p2'], SAMPLE, { convertAll: true })) === '["site-wide"]');
check('with convertAll, a subset of pages stays individual',
	JSON.stringify(WorkbenchUtils.normalisePageSelection(['p1', 'p2'], SAMPLE, { convertAll: true })) === '["p1","p2"]');
check('an empty sample never folds to Site-wide',
	JSON.stringify(WorkbenchUtils.normalisePageSelection([], [], { convertAll: true })) === '[]');
check('null inputs give an empty selection, never a throw',
	JSON.stringify(WorkbenchUtils.normalisePageSelection(null, null)) === '[]');

// ---- pageNameFrom ----

const SAMPLE_PAGES = [{ id: 'p1', name: 'Home' }, { id: 'p2', name: 'Search results' }];

check('the reserved site-wide id gets the report label', WorkbenchUtils.pageNameFrom(SAMPLE_PAGES, 'site-wide') === 'Site-wide');
check('a known page id resolves to its name', WorkbenchUtils.pageNameFrom(SAMPLE_PAGES, 'p2') === 'Search results');
check('an unknown page id gives the empty string, never an invented name', WorkbenchUtils.pageNameFrom(SAMPLE_PAGES, 'gone') === '');
check('a missing sample list is tolerated', WorkbenchUtils.pageNameFrom(null, 'p1') === '');

// ---- joinWords ----

check('joinWords joins two items with and', WorkbenchUtils.joinWords(['Home', 'Search results']) === 'Home and Search results');
check('joinWords joins three items with commas then and', WorkbenchUtils.joinWords(['Home', 'Search', 'Contact']) === 'Home, Search and Contact');
check('joinWords passes a single item through', WorkbenchUtils.joinWords(['Home']) === 'Home');
check('joinWords drops empty entries before joining', WorkbenchUtils.joinWords(['Home', '', '  ', 'Contact']) === 'Home and Contact');
check('joinWords gives the empty string for nothing', WorkbenchUtils.joinWords([]) === '' && WorkbenchUtils.joinWords(null) === '');

// ---- emailValidationMessage ----

check('an empty email is not an error (requiredness is the caller’s concern)', WorkbenchUtils.emailValidationMessage('') === '' && WorkbenchUtils.emailValidationMessage('   ') === '');
check('a valid address passes', WorkbenchUtils.emailValidationMessage('digital.accessibility@example.org') === '');
// Each fault gets a message of its own: non-empty and unlike the message
// any other fault in the same field gets.
const namesOwnFault = (messages, key) => messages[key] !== ''
	&& Object.entries(messages).every(([other, message]) => other === key || message !== messages[key]);
const EMAIL_FAULTS = Object.fromEntries(Object.entries({
	at: 'not-an-email', spaces: 'a b@example.com', dot: 'a@example', suffix: 'a@example.123',
}).map(([key, value]) => [key, WorkbenchUtils.emailValidationMessage(value)]));
check('a missing @ sign is named', namesOwnFault(EMAIL_FAULTS, 'at'));
check('spaces are refused', namesOwnFault(EMAIL_FAULTS, 'spaces'));
check('a dotless domain is refused', namesOwnFault(EMAIL_FAULTS, 'dot'));
check('a numeric suffix is refused', namesOwnFault(EMAIL_FAULTS, 'suffix'));

// ---- phoneValidationMessage ----

check('an empty phone is not an error', WorkbenchUtils.phoneValidationMessage('') === '');
check('a UK number starting 0 passes', WorkbenchUtils.phoneValidationMessage('01632 960004') === '');
check('an international number with + passes', WorkbenchUtils.phoneValidationMessage('01632 960003') === '');
const PHONE_FAULTS = Object.fromEntries(Object.entries({
	letters: 'phone me', prefix: '12345', short: '01632 96', midPlus: '01632+960',
}).map(([key, value]) => [key, WorkbenchUtils.phoneValidationMessage(value)]));
check('letters are refused', namesOwnFault(PHONE_FAULTS, 'letters'));
check('a number starting neither + nor 0 is refused', namesOwnFault(PHONE_FAULTS, 'prefix'));
check('a too-short 0-number is refused', namesOwnFault(PHONE_FAULTS, 'short'));
check('a mid-string + is refused', namesOwnFault(PHONE_FAULTS, 'midPlus'));

// ---- Linear workspace components ----

const COMPONENTS = WorkbenchUtils.LINEAR_WORKSPACE_COMPONENTS;

check('the component table carries 16 rows', COMPONENTS.length === 16);
// The criterion roll-up belongs to the final audit review, not the workspace,
// so it is not a component the settings dialog can turn off.
check('the criterion roll-up is not a workspace component',
	!COMPONENTS.some(c => c.key === 'criterionRollup'));
check('every component key is unique', new Set(COMPONENTS.map(c => c.key)).size === COMPONENTS.length);
// The table carries keys only; the copy owner holds each component's label
// and description under the same key, so the settings dialog reads both by key.
const COMPONENT_COPY = WorkbenchCopy.workspaceSettings.components;
const GROUP_COPY = WorkbenchCopy.workspaceSettings.groups;
check('every component carries a group the copy owner names and a label there',
	COMPONENTS.every(c => c.group && GROUP_COPY[c.group] && COMPONENT_COPY[c.key]?.label && typeof COMPONENT_COPY[c.key].description === 'string'));
check('the copy owner names no component the table lacks',
	Object.keys(COMPONENT_COPY).every(key => COMPONENTS.some(c => c.key === key)));
// A description is a non-obvious consequence the label lacks; self-describing labels carry none.
const CONSEQUENCE_ONLY = ['followupStructured', 'summaryJumps'];
check('self-describing labels carry no description',
	COMPONENTS.filter(c => !CONSEQUENCE_ONLY.includes(c.key)).every(c => COMPONENT_COPY[c.key]?.description === ''));
check('consequence-only components keep a description',
	CONSEQUENCE_ONLY.every(key => COMPONENT_COPY[key].description.trim().length > 0));
check('only the answer field is locked',
	COMPONENTS.filter(c => c.locked).map(c => c.key).join(',') === 'answer');
check('the three presets are barebones, balanced and full',
	JSON.stringify(WorkbenchUtils.LINEAR_WORKSPACE_PRESETS) === '["barebones","balanced","full"]');

check('an unknown preset falls back to balanced',
	WorkbenchUtils.normaliseLinearWorkspacePreset('lavish') === 'balanced');
check('null and empty presets fall back to balanced',
	WorkbenchUtils.normaliseLinearWorkspacePreset(null) === 'balanced' && WorkbenchUtils.normaliseLinearWorkspacePreset('') === 'balanced');
check('a known preset passes through',
	WorkbenchUtils.normaliseLinearWorkspacePreset('barebones') === 'barebones');

// The coverage view is the one component `full` opens and `balanced` does not,
// so those two presets differ by that key and nothing else.
const BALANCED_DEFAULTS = WorkbenchUtils.linearWorkspacePresetDefaults('balanced');
const FULL_DEFAULTS = WorkbenchUtils.linearWorkspacePresetDefaults('full');
check('full and balanced differ by the coverage view alone',
	JSON.stringify({ ...FULL_DEFAULTS, coverageView: false }) === JSON.stringify({ ...BALANCED_DEFAULTS, coverageView: false })
	&& Object.keys(FULL_DEFAULTS).join(',') === Object.keys(BALANCED_DEFAULTS).join(','));
check('the coverage view is on under full and off under balanced',
	FULL_DEFAULTS.coverageView === true && BALANCED_DEFAULTS.coverageView === false);
check('barebones turns the helper components off',
	WorkbenchUtils.linearWorkspacePresetDefaults('barebones').coverageView === false
	&& WorkbenchUtils.linearWorkspacePresetDefaults('barebones').summaryComposer === false);
check('balanced keeps the other helper components on',
	BALANCED_DEFAULTS.summaryComposer === true && BALANCED_DEFAULTS.summaryHelper === true
	&& BALANCED_DEFAULTS.pageSummary === true);

// The composition aids are the count line alone: neither the fact picker nor
// a print preview sits in the summary editor or its label/description.
{
	const composer = COMPONENT_COPY.summaryComposer;
	const composerText = `${composer.label} ${composer.description}`;
	check('the composition aids promise no fact picker and no print preview',
		!/insertable|fact/i.test(composerText) && !/print|preview/i.test(composerText));
}

// Follow-up actions carry the pages of the sources behind them, so
// follow-up page tagging is not a component of any preset.
check('followupPageScope is no longer a workspace component',
	!COMPONENTS.some(component => component.key === 'followupPageScope'));
check('no preset defines followupPageScope',
	WorkbenchUtils.linearWorkspacePresetDefaults('balanced').followupPageScope === undefined
	&& WorkbenchUtils.linearWorkspacePresetDefaults('barebones').followupPageScope === undefined
	&& WorkbenchUtils.linearWorkspacePresetDefaults('full').followupPageScope === undefined);

check('non-boolean setting values are dropped',
	JSON.stringify(WorkbenchUtils.normaliseLinearWorkspaceSettings({ preview: 'yes', pageSummary: false })) === '{"pageSummary":false}');
check('unknown setting keys are dropped',
	JSON.stringify(WorkbenchUtils.normaliseLinearWorkspaceSettings({ ghost: true })) === '{}');
check('the answer field is never stored as an override',
	JSON.stringify(WorkbenchUtils.normaliseLinearWorkspaceSettings({ answer: false, preview: true })) === '{"preview":true}');
check('a non-object gives empty settings, never a throw',
	JSON.stringify(WorkbenchUtils.normaliseLinearWorkspaceSettings(null)) === '{}'
	&& JSON.stringify(WorkbenchUtils.normaliseLinearWorkspaceSettings('preview')) === '{}');

check('an override wins over the preset default',
	WorkbenchUtils.linearWorkspaceEffectiveSettings('balanced', { preview: false }).preview === false
	&& WorkbenchUtils.linearWorkspaceEffectiveSettings('barebones', { preview: true }).preview === true);
check('the answer field is forced on even against a stored override',
	WorkbenchUtils.linearWorkspaceEffectiveSettings('barebones', { answer: false }).answer === true);
check('componentEnabled reads the effective settings',
	WorkbenchUtils.linearWorkspaceComponentEnabled('balanced', { preview: false }, 'preview') === false
	&& WorkbenchUtils.linearWorkspaceComponentEnabled('barebones', { preview: true }, 'preview') === true);

const GROUPS = WorkbenchUtils.linearWorkspaceComponentGroups();
check('the groups follow first appearance in the table',
	GROUPS.map(g => g.key).join() === [...new Set(COMPONENTS.map(component => component.group))].join()
	&& GROUPS.every(g => !!GROUP_COPY[g.key]));
check('every component lands in exactly one group',
	GROUPS.reduce((total, group) => total + group.components.length, 0) === COMPONENTS.length);

// ---- longDate ----

check('longDate formats a valid ISO date', WorkbenchUtils.longDate('2026-12-04') === '4 December 2026');
check('longDate rejects out-of-range months and impossible calendar dates',
	WorkbenchUtils.longDate('2026-00-01') === ''
	&& WorkbenchUtils.longDate('2026-13-01') === ''
	&& WorkbenchUtils.longDate('2026-02-30') === ''
	&& WorkbenchUtils.longDate('2025-02-29') === ''
	&& WorkbenchUtils.longDate('2024-02-29') === '29 February 2024');

// ---- addCalendarMonths ----
// The statement's next review date: a day the target month lacks becomes
// that month's last day instead of spilling into the month after.
[
	['2026-01-31', 1, '2026-02-28'],
	['2028-01-31', 1, '2028-02-29'],
	['2026-03-31', 1, '2026-04-30'],
	['2026-08-31', 6, '2027-02-28'],
	['2024-02-29', 12, '2025-02-28'],
	['2026-05-15', 12, '2027-05-15'],
	['2026-12-31', 2, '2027-02-28'],
	['2026-03-31', -1, '2026-02-28'],
	['2026-02-30', 12, ''],
	['2026-13-01', 1, ''],
	['not a date', 12, ''],
	['2026-01-31', 1.5, ''],
].forEach(([iso, months, expected]) => {
	const actual = typeof WorkbenchUtils.addCalendarMonths === 'function' ? WorkbenchUtils.addCalendarMonths(iso, months) : undefined;
	check(`addCalendarMonths(${iso}, ${months}) is '${expected}'`, actual === expected);
});

check('an issue title stops at a real sentence end, not at an abbreviation or an address',
	WorkbenchUtils.issueTitle('Some controls, e.g. the date picker, trap focus. Other text.', 'x') === 'Some controls, e.g. the date picker, trap focus.'
	&& WorkbenchUtils.issueTitle('See St. Andrews and example.com for details. More.', 'x') === 'See St. Andrews and example.com for details.');
check('a long issue title is cut at a word boundary with an ellipsis, within its limit', (() => {
	const title = WorkbenchUtils.issueTitle('word '.repeat(60).trim() + '.', 'x');
	return title.endsWith('...') && title.length <= 120 && /(^| )word\.\.\.$/.test(title);
})());
check('an issue title falls back when there is no text', WorkbenchUtils.issueTitle('', 'Keyboard traps') === 'Keyboard traps');

if (failures) {
	console.error(`${failures} workbench-utils smoke check(s) failed.`);
} else {
	console.log('All workbench-utils smoke checks passed.');
}
process.exit(failures ? 1 : 0);
