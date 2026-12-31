// User-facing copy style scan: hints, labels and aria-labels must address the
// user, not explain the design.
//
// Run: node tests/js/smoke_user_copy_style.js
//
// AGENTS.md, "Editing and copy": hint, label and aria-label text states what
// the user needs or what happens next, never the rationale behind the
// behaviour. Rationale belongs in docs/DESIGN_DECISIONS.md and in code
// comments. This scan is that rule's enforcement.
//
// The leak it exists to catch is specific: an implementer is given a reason
// ("element checks stay in scope because authors could add content later"),
// that sentence is the best-phrased text in reach when a hint needs writing,
// and it ships verbatim. The historical examples in HISTORICAL_LEAKS below are
// real strings that shipped this way, kept here as fixtures so the pattern set
// can prove it still recognises them.
//
// The pattern set is deliberately narrow. Bare "never" and "always" are not
// flagged: plenty of legitimate copy uses them ("Screenshot never taken"), and
// a rule that cries wolf gets an allowlist entry instead of a rewrite.
'use strict';

const fs = require('fs');
const path = require('path');
const { constantValues, stripJsComments } = require('./helpers/source-text');

const ROOT = path.join(__dirname, '..', '..');

// Markup sources. HTML files are scanned as written; the two script files carry
// most Workbench and Scanner interface copy inside HTML template literals, so
// the same extraction runs over their raw text.
const MARKUP_FILES = [
	'index.html',
	'extension/sidepanel/sidepanel.html',
	'app/script.js',
	'extension/sidepanel/sidepanel.js',
	// Builds its own dialogs and status line, so its copy is
	// interface copy even though it never appears in index.html.
	'app/workbench-generate.js',
];

// Copy modules, required in Node and walked for every string value.
const COPY_MODULES = [
	'extension/shared/copy.js',
	'app/workbench-copy.js',
	// Carries the storage-full remediation banner, which is interface copy even
	// though it lives beside the thresholds that raise it.
	'app/workbench-storage.js',
	// Carries the linear-workspace component labels and descriptions the
	// settings dialog renders, and the contact validation messages, so its
	// sentences are interface copy wherever they sit in the module.
	'app/workbench-utils.js',
	// Carries the template check's problems and warnings and the names of
	// the values a template's own fields can take, which the generate
	// dialog shows as written.
	'app/report-template-check.js',
	// Carries Settings › Team's labels, hints, refusals and
	// confirmations, which it writes into the dialog as they are.
	'app/workbench-team-pack.js',
	// Carries every word of the window files are opened in.
	'app/workbench-open-file.js',
];

// The on-page card builds every string in JavaScript, inside a closed shadow
// root — no markup to scan and no copy module to walk — so it is scanned as
// its own kind: the text it writes into elements, the titles it sets, and the
// descriptions it points assistive technology at. It is the surface most
// exposed to this leak: it is written next to the design notes that explain
// why the card behaves as it does.
const SCRIPT_TEXT_FILES = [
	'extension/content/card.js',
];

// Validation modules whose messages the Workbench prints verbatim in its
// startup banner when a supplied document is invalid. Each message is
// pushed onto an error list as a literal, and those literals are scanned:
// the module's other strings are instructions for an AI model, which no
// auditor reads.
const ERROR_TEXT_FILES = [
	'app/workbench-ai-style.js',
	// The signed pack's field and key file problems, which the Organisation
	// pack dialog prints inside its refusals.
	'app/workbench-team-bundle.js',
];

// Hint classes carry the explanatory copy most exposed to this leak; aria-label
// values are read aloud in full, so a rationale sentence there is worse still.
// The sidebar carries the progress card's own heading and status text as
// plain paragraphs, so those are scanned as well.
const SIDEBAR_BLOCK = /<aside id="tips-sidebar"[\s\S]*?<\/aside>/;
const SIDEBAR_TEXT = /<(?:p|h3)(?:\s[^>]*)?>([^<]+)</g;
const HINT_TEXT = /class="[^"]*(?:field-hint|section-hint|hint-text|guided-step-hint)[^"]*"[^>]*>([^<]+)/g;
const ARIA_LABEL = /aria-label="([^"]+)"/g;
// textContent = '…' / .title = '…' / .textContent = `…`, in single quotes,
// double quotes or a template literal. Concatenations and interpolations
// normalise to a placeholder-free sentence like every other extraction.
const SCRIPT_TEXT = /(?:textContent|\.title)\s*=\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g;
// A copy module can hold a sentence in a helper's return rather than in an
// exported table - the contact validation messages are the live example - and
// walking the exported values alone would never see it. The module source is
// scanned for returned literals as well.
const ERROR_TEXT = /errors\.push\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g;
const RETURNED_TEXT = /return\s+(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g;

// Each pattern names the shape of rationale it catches, not a banned word.
const PATTERNS = [
	{ name: 'because-clause', re: /\bbecause\b/i, catches: 'justifies the behaviour instead of stating it' },
	{ name: 'so-that-clause', re: /\bso that\b/i, catches: 'states the purpose a decision served' },
	{ name: 'stays-in-scope', re: /\bstays? in scope\b/i, catches: 'internal scoping vocabulary' },
	{ name: 'never-silently', re: /\bnever silently\b/i, catches: 'reassurance aimed at a reviewer, not a user' },
	{ name: 'never-assumed', re: /\bnever (?:assumed|blocked|gated)\b/i, catches: 'defends a design choice the user did not ask about' },
	// "Month and year – the report describes this month" and its relatives: a
	// dash, then a gloss on what the field or system means rather than what to
	// do with it. Em dash included as well as the house en dash, since a leak
	// can arrive in either punctuation.
	{ name: 'dash-gloss', re: / [–—] the \w+ (?:describes|means|is|does)\b/i, catches: 'explains what the thing is rather than what to enter' },
	// "(replaces pushed announcements in quiet mode)": a bracketed aside that
	// explains the control's role in the design rather than what it does.
	{ name: 'exclamation-mark', re: /!/, catches: 'an exclamation mark in interface copy' },
	{ name: 'parenthetical-role', re: /\((?:replaces|instead of|used (?:for|by|in)|only (?:in|for|when))\b[^)]*\)/i, catches: 'a bracketed aside explains the design role of the control' },
	// "Each line shows…", "rolled up to each report criterion", "shows as not
	// assessed": the product describing how it derives what is on screen,
	// where a hint should say what to do with it.
	{ name: 'model-description', re: /\b(?:shows as|reads as (?:passing|not)|is (?:not yet )?reflected|each (?:line|row) shows|rolled up)\b/i, catches: 'describes how the product derives its rows instead of naming an action' },
	// "Unresolved means not yet answered – not the same as passing": a gloss
	// that defends a meaning by saying what it is not.
	{ name: 'negative-gloss', re: /\bmeans\b[^.–—]* [–—] not\b/i, catches: 'glosses a term by what it is not' },
	// "worth a second look", "thin evidence", "walks you through": a figure of
	// speech standing where the check to make or the thing missing belongs.
	{ name: 'metaphor', re: /\b(?:worth a second look|thin evidence|walks you through)\b/i, catches: 'a figure of speech where the mechanism belongs' },
];

// Command descriptions are read on the browser's shortcuts page as the
// auditor's shortcut vocabulary, so they are interface copy too.
const MANIFEST_COMMAND_FILES = [
	'extension/manifest.json',
];

// Strings that trip a pattern and are still correct copy. Each states a
// consequence the user needs, so rewriting them would remove information
// rather than rationale. Every entry needs a reason, and every entry must still
// match live copy - a stale exemption silently widens the scan's blind spot.
const EXEMPT_STRINGS = [
	{
		match: 'need rechecking because the selected automated tools changed',
		why: 'the because-clause is the user-visible cause of the recheck and tells them what to do about it',
	},
	{
		match: 'The Workbench could not start because the supplied profile settings are invalid.',
		why: 'the because-clause names the invalid document the user must correct or remove before reloading',
	},
	{
		match: 'The Workbench could not start because the supplied question packs are invalid.',
		why: 'the because-clause names the invalid document the user must correct or remove before reloading',
	},
	{
		match: 'The Workbench could not start because the supplied report formats are invalid.',
		why: 'the because-clause names the invalid document the user must correct or remove before reloading',
	},
];

// Real strings that shipped as rationale. Fixtures, not live copy: they prove
// the pattern set still recognises the leak it was written for.
const HISTORICAL_LEAKS = [
	'Tick when authors can add their own content (images, video, documents, tables and so on). Element-specific checks then stay in scope even when nothing of that type was found on the sample pages, because authors could add it later.',
	'Month and year – the report describes this month.',
	'A criterion with no question in the set is reported as not assessed – never silently skipped.',
	'Unresolved means not answered yet – never assumed passing.',
	'Guided audit: repeat the current step instruction (replaces pushed announcements in quiet mode)',
	'Welcome! Open a section to see relevant guidance here.',
	'Answers and mapped automated findings rolled up to each report criterion. Unresolved means not yet answered – not the same as passing.',
	'Each line shows the checks and findings logged against a page. Expand a line to see them and open the link to revisit it.',
	'Every WCAG criterion and practice check, with its tested status. A criterion outside the active question set shows as not assessed.',
	'New here? The tutorial walks you through a practice audit.',
	'Point out thin evidence at final review',
	'Answers worth a second look',
];

// A leak that shipped must not come back. The replacement is free to be cut
// or reworded - the style rules below judge whatever is live - but the exact
// sentence that shipped as rationale may not reappear anywhere in the copy.

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

// Template placeholders are runtime values, not copy. Drop them, then settle
// whitespace so a string that wraps across source lines reads as one sentence.
function normalise(value) {
	return String(value).replace(/\$\{[^}]*\}/g, ' ').replace(/\s+/g, ' ').trim();
}

const strings = [];
function record(source, value) {
	const text = normalise(value);
	if (text) strings.push({ source, text });
}

for (const relative of MARKUP_FILES) {
	const full = path.join(ROOT, relative);
	if (!fs.existsSync(full)) {
		check(`${relative} exists to scan`, false, 'update MARKUP_FILES if the file moved');
		continue;
	}
	const text = fs.readFileSync(full, 'utf8');
	for (const match of text.matchAll(HINT_TEXT)) record(relative, match[1]);
	for (const match of text.matchAll(ARIA_LABEL)) record(relative, match[1]);
	if (relative === 'index.html') {
		const sidebar = (text.match(SIDEBAR_BLOCK) || [''])[0];
		for (const match of sidebar.matchAll(SIDEBAR_TEXT)) record(`${relative}:sidebar`, match[1]);
	}
}

for (const relative of MANIFEST_COMMAND_FILES) {
	const full = path.join(ROOT, relative);
	if (!fs.existsSync(full)) {
		check(`${relative} exists to scan`, false, 'update MANIFEST_COMMAND_FILES if the file moved');
		continue;
	}
	const commands = JSON.parse(fs.readFileSync(full, 'utf8')).commands || {};
	const names = Object.keys(commands);
	names.forEach(name => record(`${relative}:commands.${name}`, commands[name].description || ''));
	check(`${relative} yielded command descriptions to scan`, names.length > 0, `${names.length} commands`);
}

for (const relative of SCRIPT_TEXT_FILES) {
	const full = path.join(ROOT, relative);
	if (!fs.existsSync(full)) {
		check(`${relative} exists to scan`, false, 'update SCRIPT_TEXT_FILES if the file moved');
		continue;
	}
	const text = fs.readFileSync(full, 'utf8');
	let found = 0;
	for (const match of text.matchAll(SCRIPT_TEXT)) {
		record(relative, match[1] || match[2] || match[3] || '');
		found += 1;
	}
	// A regex that stopped matching would report a clean file having read
	// nothing at all.
	check(`${relative} yielded interface strings to scan`, found > 10, `${found} strings`);
}

for (const relative of ERROR_TEXT_FILES) {
	const full = path.join(ROOT, relative);
	if (!fs.existsSync(full)) {
		check(`${relative} exists to scan`, false, 'update ERROR_TEXT_FILES if the file moved');
		continue;
	}
	const text = fs.readFileSync(full, 'utf8');
	let found = 0;
	for (const match of text.matchAll(ERROR_TEXT)) {
		record(`${relative}:error`, match[1] || match[2] || match[3] || '');
		found += 1;
	}
	check(`${relative} yielded validation messages to scan`, found > 10, `${found} strings`);
}

function walk(source, value, keyPath) {
	if (typeof value === 'string') {
		record(`${source}:${keyPath}`, value);
		return;
	}
	if (!value || typeof value !== 'object') return;
	for (const key of Object.keys(value)) {
		walk(source, value[key], keyPath ? `${keyPath}.${key}` : key);
	}
}

for (const relative of COPY_MODULES) {
	const full = path.join(ROOT, relative);
	if (!fs.existsSync(full)) {
		check(`${relative} exists to scan`, false, 'update COPY_MODULES if the file moved');
		continue;
	}
	// eslint-disable-next-line global-require
	walk(relative, require(full), '');
	const source = fs.readFileSync(full, 'utf8');
	for (const match of source.matchAll(RETURNED_TEXT)) {
		record(`${relative}:returned`, match[1] || match[2] || match[3] || '');
	}
}

// The contact validation messages are the reason the returned-literal pass
// exists; if it stopped matching they would leave the scan unnoticed.
check(
	'the contact validation messages are in the scan',
	strings.some(entry => entry.text === 'Email address must not contain spaces.')
		&& strings.some(entry => entry.text === 'Use + only at the start of an international phone number.'),
	'workbench-utils.js returned-literal extraction found nothing',
);

// A broken extraction would report a clean tree having read nothing.
check('the scan extracted user-facing strings', strings.length > 100, `${strings.length} strings`);

function isExempt(text) {
	return EXEMPT_STRINGS.some(entry => text === entry.match || text.includes(entry.match));
}

const flagged = [];
for (const entry of strings) {
	if (isExempt(entry.text)) continue;
	for (const pattern of PATTERNS) {
		if (pattern.re.test(entry.text)) {
			flagged.push(`${entry.source}\n    [${pattern.name}] ${pattern.catches}\n    "${entry.text}"`);
		}
	}
}

check(
	'no hint, label or aria-label explains the design rationale',
	flagged.length === 0,
	flagged.join('\n  '),
);

// House style over the Workbench copy module: every string it exports is
// interface copy, so none carries a contraction or an unspaced em dash.
// The published statement heading keeps its contraction in statement-html.js;
// the Workbench's own wording of that section is the uncontracted form.
{
	// eslint-disable-next-line global-require
	const prose = require(path.join(ROOT, 'app', 'report-prose.js'));
	const houseStyle = [];
	for (const entry of strings) {
		if (!entry.source.startsWith('app/workbench-copy.js:') && !ERROR_TEXT_FILES.some(file => entry.source.startsWith(`${file}:`))) continue;
		for (const issue of prose.houseStyleIssues(entry.text)) {
			if (issue.kind === 'contraction' || issue.kind === 'dash') {
				houseStyle.push(`${entry.source}\n    [${issue.kind}] "${issue.offending_text}" in "${entry.text}"`);
			}
		}
	}
	check('workbench-copy.js strings and startup validation messages carry no contraction or unspaced em dash', houseStyle.length === 0, houseStyle.join('\n  '));
	check('the house-style pass read the Workbench copy module', strings.some(entry => entry.source.startsWith('app/workbench-copy.js:')));
}

// The Workbench copy module holds user-facing text and nothing else: a
// design note beside a string is one a copy reviewer cannot tell from copy,
// and the rename sweep never reaches it. Rationale lives in
// docs/DESIGN_DECISIONS.md. The one-line file header above the module
// wrapper is the file's own contract and is allowed.
{
	const source = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
	const body = source.slice(source.indexOf('(function'));
	const comments = body.split('\n')
		.map((line, index) => ({ line, number: index + 1 }))
		.filter(({ line }) => /^\s*(?:\/\/|\/\*)/.test(line))
		.map(({ line, number }) => `${number}: ${line.trim()}`);
	check('workbench-copy.js has a module wrapper to scan below', body.length > 0);
	check('workbench-copy.js carries no comment below its header', comments.length === 0, comments.join('\n  '));
}

// Sentence-shaped literals in the Workbench sources belong to the copy
// owner, workbench-copy.js. The counts below are an upper bound that may
// only fall: a file that gains a sentence outside the owner fails, and a
// file that loses one prints the lower number so the bound can be tightened
// deliberately. A sentence-shaped literal is one that starts with a capital
// letter, has at least four words and reads as prose (two lower-case words
// in a row).
//
// The budget guards interface copy: text an auditor reads. The instructions
// sent to an AI model are read by the model alone and never reach the page,
// so they are not interface copy and have no place in the copy owner. They
// are recognised by where they live – the value of an AI system-prompt or
// task constant, or of a constant such a value is built from by name – and
// each literal inside one is left out of the count once.
const SENTENCE_SHAPED = /^[A-Z][a-z]/;
const MODEL_PROMPT_CONSTANT = /^AI_[A-Z0-9_]+_(?:SYSTEM|TASK)$/;
const STRING_LITERAL = /(?<!\w)(['"`])((?:(?!\1)[^\\\n]|\\.){12,}?)\1/g;
function modelPromptValues(source) {
	const prompts = constantValues(source, MODEL_PROMPT_CONSTANT);
	const named = new Set(prompts.map(entry => entry.name));
	const parts = new Set();
	prompts.forEach(entry => {
		for (const match of entry.value.matchAll(/\bAI_[A-Z0-9_]+\b/g)) if (!named.has(match[0])) parts.add(match[0]);
	});
	return prompts.concat(parts.size ? constantValues(source, { test: name => parts.has(name) }) : []);
}
function sentenceLiterals(file) {
	const source = fs.readFileSync(file, 'utf8');
	let hits = [];
	if (file.endsWith('.html')) {
		for (const match of source.matchAll(/>([^<>{}]{12,})</g)) hits.push(match[1].trim());
	} else {
		const code = stripJsComments(source);
		for (const match of code.matchAll(STRING_LITERAL)) hits.push(match[2]);
		const sentToModel = new Map();
		modelPromptValues(source).forEach(entry => {
			for (const match of entry.value.matchAll(STRING_LITERAL)) sentToModel.set(match[2], (sentToModel.get(match[2]) || 0) + 1);
		});
		hits = hits.filter(text => {
			const left = sentToModel.get(text) || 0;
			if (!left) return true;
			sentToModel.set(text, left - 1);
			return false;
		});
	}
	return hits.filter(text => SENTENCE_SHAPED.test(text) && text.split(/\s+/).length >= 4 && /[a-z]{2} [a-z]{2}/.test(text));
}
// A view has one primary task, so a reader meets a handful of hints at most.
// The cap is per section, and a section that needs more explanation than this
// wants a disclosure rather than another paragraph.
{
	const HINTS_PER_SECTION = 4;
	const crowded = [];
	for (const file of ['index.html', 'extension/sidepanel/sidepanel.html']) {
		const source = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
		for (const block of source.split(/<(?:section|dialog|fieldset)\b/).slice(1)) {
			const body = block.split(/<\/(?:section|dialog|fieldset)>/)[0];
			const id = (body.match(/id="([^"]+)"/) || [])[1] || '(unnamed)';
			const hints = (body.match(/class="[^"]*(?:field-hint|hint-text|section-hint)/g) || []).length;
			if (hints > HINTS_PER_SECTION) crowded.push(`${file} ${id}: ${hints} hints`);
		}
	}
	check(`no section renders more than ${HINTS_PER_SECTION} hint paragraphs`, crowded.length === 0, crowded.join(' | '));
}

const LITERAL_BUDGETS = [
	{ file: 'app/script.js', budget: 72 },
	{ file: 'index.html', budget: 19 },
	{ file: 'app/workbench-utils.js', budget: 11 },
	{ file: 'extension/sidepanel/sidepanel.js', budget: 148 },
];
// The budget is an upper bound, never an equality: an exact ratchet turns a
// copy cut red, so trimming a hint would have to be paid for with a new one.
LITERAL_BUDGETS.forEach(({ file, budget }) => {
	const found = sentenceLiterals(path.join(ROOT, file));
	check(`${file} holds no more than ${budget} sentence-shaped literals outside the copy owner`, found.length <= budget, `${found.length} found: ${found.slice(0, 5).map(text => JSON.stringify(text.slice(0, 60))).join(', ')}`);
	if (found.length < budget) console.log(`  NOTE ${file} now holds ${found.length}; lower its budget to ${found.length} to keep the bound tight`);
});

// A hint names an action. These patterns catch the two shapes that replace
// one: a sentence whose subject is the product describing what it does with
// the value, and a point-in-time sentence about the product's own history,
// which is stale the day it ships.
const NARRATION_PATTERNS = [
	{ name: 'routing narration', re: /\b(?:is|are|was|were)\s+(?:already\s+|automatically\s+|only\s+)?(?:excluded|recorded|marked as|filled in|left out|counted|published as|governed by)\b/i },
	{ name: 'reassurance about what the product will not do', re: /\b(?:does|do|will)\s+not\s+(?:change|block|stop|ask|affect)\b/i },
	{ name: 'field-population narration', re: /\bFilled in from\b|\bLists the\b|\bUsed to fill\b|\b(?:refreshes|restates|populates)\b/i },
	{ name: 'report-mechanism narration', re: /\bThe report (?:prints|generator reports)\b/i },
	{ name: 'export reassurance', re: /\bNothing (?:here stops|is sent)\b/i },
	{ name: 'point-in-time product note', re: /\bnow lives\b|\bstays available\b/i },
];
{
	const HINT_CLASSES = /class="[^"]*(?:field-hint|page-picker-hint|report-preview-note|hint-text|helper-note|vs-tip|section-hint|rv-help|empty-note)[^"]*"[^>]*>([^<]*)</g;
	const narrating = [];
	for (const file of ['app/script.js', 'index.html', 'extension/sidepanel/sidepanel.html']) {
		const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
		HINT_CLASSES.lastIndex = 0;
		let match;
		while ((match = HINT_CLASSES.exec(source))) {
			const text = normalise(match[1]);
			if (!text || isExempt(text)) continue;
			for (const pattern of NARRATION_PATTERNS) {
				if (pattern.re.test(text)) narrating.push(`${file}\n    [${pattern.name}] "${text}"`);
			}
		}
	}
	check('no hint narrates the mechanism instead of naming an action', narrating.length === 0, narrating.join('\n  '));
}

// Question-bank tips are hints, held outside the copy owner because the
// Scanner mirrors the file byte-for-byte. They answer to the same bar: an
// action within 30 words, no sentence over 25, and no criterion number the
// question already carries in its own criteria field.
{
	const bank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
	const tips = Array.from(bank.matchAll(/\btip: '((?:[^'\\]|\\.)*)'/g), entry => entry[1].replace(/\\'/g, "'"));
	check('the question bank exposes tips to check', tips.length > 50, `${tips.length} tips`);
	const words = text => text.split(/\s+/).filter(Boolean).length;
	const overLength = tips.filter(tip => words(tip) > 30);
	check('every question-bank tip stays within 30 words', overLength.length === 0, overLength.map(tip => tip.slice(0, 70)).join('\n  '));
	const longSentences = tips.flatMap(tip => tip.split(/(?<=[.?!])\s+/)).filter(sentence => words(sentence) > 25);
	check('no question-bank tip carries a sentence of more than 25 words', longSentences.length === 0, longSentences.join('\n  '));
	const criterionPrefixed = tips.filter(tip => /^WCAG \d/.test(tip));
	check('no question-bank tip restates the criterion number the question already carries', criterionPrefixed.length === 0, `${criterionPrefixed.length} tips`);
	const latin = tips.concat(Array.from(bank.matchAll(/\btext: '((?:[^'\\]|\\.)*)'/g), entry => entry[1]))
		.filter(text => /\b(?:e\.g\.|i\.e\.|etc\.)/.test(text));
	check('the question bank uses plain English rather than Latin abbreviations', latin.length === 0, latin.map(text => text.slice(0, 70)).join('\n  '));
}

// Several pack actions appear only for a particular file or publisher.
// Include their catalogue entries and buttons built directly in markup.
{
	const labels = new Set();
	const add = value => {
		const text = normalise(value);
		if (/(?:^| )packs?(?=$|[ .,’?])/i.test(text) && !/^packs?$/.test(text)) labels.add(text);
	};
	const packLabelFiles = fs.readdirSync(path.join(ROOT, 'app')).filter(name => /^(?:workbench-.*\.js|script\.js)$/.test(name))
		.map(name => `app/${name}`).concat('index.html');
	for (const file of packLabelFiles) {
		const raw = fs.readFileSync(path.join(ROOT, file), 'utf8');
		const source = file.endsWith('.js') ? stripJsComments(raw) : raw;
		for (const [, text] of source.matchAll(/<(?:button|h[1-6]|legend|summary)\b[^>]*>([^<]*)</gi)) add(text);
		// The bundle also contains the note written into exported keys.
		if (file === 'app/workbench-team-bundle.js') continue;
		for (const [, , text] of source.matchAll(/(?:\w+\s*:(?!:)|=>|\bconst\s+\w+\s*=)\s*(['"`])((?:\\.|(?!\1)[^\n])*)\1/g)) add(text);
	}
	const unnamed = [...labels].filter(text => !/\b(?:Auditpad|[Qq]uestion) packs?\b/.test(text));
	check('Workbench pack labels identify the kind of pack', labels.size > 0 && !unnamed.length, unnamed.join('\n  '));
}

// One term per concept. The forbidden variants are the ones the Interface
// Termbase in docs/DESIGN_DECISIONS.md retires; a reader who meets two of
// them cannot tell whether two things are being asked for.
const FORBIDDEN_TERMS = [
	{ term: 'automated error', instead: 'automated finding' },
	{ term: 'sampled page', instead: 'sample page' },
	{ term: 'Project Details', instead: 'Project details' },
	{ term: 'Log a failure', instead: 'Log a finding' },
	{ term: 'Failure logged', instead: 'Finding logged' },
	{ term: 'Recommended fix', instead: 'Follow-up action' },
	{ term: 'Recommended follow-up action', instead: 'Follow-up action' },
	{ term: 'sample plan', instead: 'the sample' },
	{ term: 'Record noteworthy elements', instead: 'Log an element' },
	{ term: 'Log page elements', instead: 'Log an element' },
	// The Workbench's AI settings are a page of Settings, named Settings › AI
	// help wherever copy sends the auditor there; "AI settings" names only the
	// data that Save and Remove act on, never a place to go.
	{ term: 'in AI settings', instead: 'on Settings › AI help' },
	{ term: 'AI settings ›', instead: 'Settings › AI help ›' },
	{ term: 'Linear workspace setting', instead: 'Settings › Audit screen' },
	// The signed bundle is an Auditpad pack. The question pack editor’s layer
	// options are layers. The Team page is where the bundle itself is named.
	{ term: 'Organisation pack', instead: 'Organisation layer', except: 'app/workbench-team-pack.js' },
	{ term: 'Audit pack', instead: 'Audit layer' },
	// The summary's list holds failed checks and findings, so its entries
	// are items to cover.
	{ term: 'no recorded failures', instead: 'Nothing to cover yet' },
	{ term: 'Every finding is covered', instead: 'Every item is covered' },
	{ term: 'drafted findings covered', instead: 'drafted items covered' },
];
{
	const termFiles = ['app/script.js', 'index.html', 'app/workbench-copy.js', 'app/workbench-team-pack.js', 'app/question-bank.js', 'extension/shared/copy.js', 'extension/sidepanel/sidepanel.html', 'extension/sidepanel/sidepanel.js', 'extension/content/card.js', 'extension/background/service-worker.js'];
	const strayTerms = [];
	for (const file of termFiles) {
		const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
		// Comments carry code identifiers such as the sample-plan module, so
		// only the code that renders is checked.
		const rendered = file.endsWith('.html')
			? source.replace(/<!--[\s\S]*?-->/g, '')
			: stripJsComments(source);
		for (const entry of FORBIDDEN_TERMS) {
			if (entry.except !== file && rendered.includes(entry.term)) strayTerms.push(`${file}: "${entry.term}" — use "${entry.instead}"`);
		}
	}
	check('no retired term survives on a Workbench or Scanner surface', strayTerms.length === 0, strayTerms.join('\n  '));
}

// House style over the interface strings this file already extracts: a
// hyphen standing in for a spaced en dash reads as a range, not a pause.
{
	// eslint-disable-next-line global-require
	const prose = require(path.join(ROOT, 'app', 'report-prose.js'));
	const dashes = [];
	for (const entry of strings) {
		for (const issue of prose.houseStyleIssues(entry.text)) {
			if (issue.kind === 'dash') dashes.push(`${entry.source}\n    "${entry.text}"`);
		}
	}
	check('no interface string uses a hyphen where a spaced en dash belongs', dashes.length === 0, dashes.join('\n  '));
}

// Guard the scan: patterns that stopped matching would pass a tree full of
// rationale.
for (const leak of HISTORICAL_LEAKS) {
	check(
		`the scan still recognises a shipped leak: "${leak.slice(0, 48)}..."`,
		PATTERNS.some(pattern => pattern.re.test(leak)),
		'a pattern was narrowed past the leak it was written for',
	);
}

// A revert is caught by the leak itself reappearing, not by pinning the exact
// sentence that replaced it: a hint that gets shorter is not a regression.
const corpus = strings.map(entry => entry.text);
for (const leak of HISTORICAL_LEAKS) {
	const gone = normalise(leak);
	check(
		`the shipped leak has not come back: "${gone.slice(0, 48)}..."`,
		!corpus.some(text => text === gone || text.includes(gone)),
		'the rationale sentence is live copy again',
	);
}

// Exemptions are debts against real strings. When the string goes, so does the
// exemption.
for (const entry of EXEMPT_STRINGS) {
	check(
		`the exemption for "${entry.match.slice(0, 44)}..." still matches live copy (${entry.why})`,
		corpus.some(text => text === entry.match || text.includes(entry.match)),
		'remove the exemption once the copy it covers has gone',
	);
}

console.log(failures
	? `\nFAILED (${failures})`
	: `\nUser-facing copy style checks passed: ${strings.length} strings from ${MARKUP_FILES.length + COPY_MODULES.length + SCRIPT_TEXT_FILES.length + MANIFEST_COMMAND_FILES.length} sources, ${PATTERNS.length} patterns, ${EXEMPT_STRINGS.length} exemptions`);
process.exit(failures ? 1 : 0);
