/* Focused smoke for Scanner content ownership.
   Run: node extension/tests/smoke_content_catalogue.js */
'use strict';

const fs = require('fs');
const path = require('path');
const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');
const { stripJsComments } = require('../../tests/js/helpers/source-text.js');

const ROOT = path.join(__dirname, '..');
const consumers = {
	guided: path.join(ROOT, 'shared', 'guided.js'),
	review: path.join(ROOT, 'shared', 'review-guidance.js'),
	recommendation: path.join(ROOT, 'shared', 'recommendations.js'),
	panel: path.join(ROOT, 'sidepanel', 'sidepanel.js'),
	settings: path.join(ROOT, 'shared', 'settings-cards.js'),
	card: path.join(ROOT, 'content', 'card.js'),
	pageTools: path.join(ROOT, 'content', 'helpers.js'),
	keys: path.join(ROOT, 'shared', 'keyboard-bindings.js'),
	worker: path.join(ROOT, 'background', 'service-worker.js'),
};

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

console.log('Scanner content catalogue proof');

const keyPattern = /(?:ScannerContent\.text|contentText)\(\s*['"]([^'"]+)['"]/g;
const used = new Set();
const sourceByConsumer = {};
Object.entries(consumers).forEach(([name, file]) => {
	const source = fs.readFileSync(file, 'utf8');
	sourceByConsumer[name] = source;
	const ownKeys = new Set(Array.from(source.matchAll(keyPattern), match => match[1]));
	ownKeys.forEach(key => used.add(key));
	check(ownKeys.size > 0, `${name} consumes named catalogue keys`);
});

const catalogueProblems = ScannerContent.validateCatalogue(used);
check(catalogueProblems.length === 0, `catalogue has no missing or unused keys${catalogueProblems.length ? `: ${catalogueProblems.join(' | ')}` : ''}`);

const duplicateValues = [];
const keysByValue = new Map();
Object.entries(ScannerContent.CATALOGUE).forEach(([key, value]) => {
	if (!keysByValue.has(value)) keysByValue.set(value, []);
	keysByValue.get(value).push(key);
});
keysByValue.forEach((keys, value) => {
	if (keys.length > 1) duplicateValues.push(`${JSON.stringify(value)}: ${keys.join(', ')}`);
});
check(duplicateValues.length === 0, `one catalogue key owns each exact string${duplicateValues.length ? `: ${duplicateValues.join(' | ')}` : ''}`);

// The model a feature falls back to has one name, the one its field label
// in the panel carries: the text model.
const mainModel = Object.entries(ScannerContent.CATALOGUE).filter(([, value]) => /main model/i.test(value)).map(([key]) => key);
check(mainModel.length === 0 && /text model/.test(ScannerContent.text('ai.panel.featureModel.main')),
	`the fallback model is called the text model, never the main model${mainModel.length ? `: ${mainModel.join(', ')}` : ''}`);

function productSourceFiles(directory) {
	return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
		const fullPath = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === 'tests' || entry.name === 'vendor') return [];
			return productSourceFiles(fullPath);
		}
		if (!/\.(?:js|html)$/.test(entry.name) || fullPath === path.join(ROOT, 'shared', 'copy.js')) return [];
		return [fullPath];
	});
}
// The AI writing style module and its example texts, and the Testing coach
// module with its exceptions list and WCAG 2.2 retrieval, are mirrored from
// the Workbench and hold text addressed to a model – task instructions,
// example replies and the grounding it quotes – never interface copy, so a
// phrase they share with a catalogue string is not a consumer literal.
const MODEL_TEXT_MIRRORS = ['workbench-ai-style.js', 'ai-exemplars.js', 'workbench-coach.js', 'wcag-exceptions.js', 'workbench-wcag-retrieval.js']
	.map(name => path.join(ROOT, 'shared', name));
const productSources = productSourceFiles(ROOT)
	.filter(file => !MODEL_TEXT_MIRRORS.includes(file))
	.map(file => ({ file, source: fs.readFileSync(file, 'utf8') }));
// Buttons in generated cards and optional tutorial steps are not all present
// in a single panel. Check their source labels alongside the copy catalogue.
const { SHARED_MODULES } = require('../../tools/sync-mirrors.js');
const packStrings = Object.entries(ScannerContent.CATALOGUE);
for (const { file, source } of productSources) {
	if (SHARED_MODULES.includes(path.basename(file))) continue;
	const markup = file.endsWith('.js') ? stripJsComments(source) : source;
	for (const match of markup.matchAll(/<(button|summary|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
		packStrings.push([path.relative(ROOT, file), match[2].replace(/<[^>]*>|\$\{[^}]*\}/g, ' ')]);
	}
	for (const match of markup.matchAll(/(?:\b(?:label|heading|title)\s*:|\.textContent\s*=)\s*(['"`])([^'"`\n]*)\1/g)) {
		packStrings.push([path.relative(ROOT, file), match[2]]);
	}
}
const unnamed = [];
for (const [key, value] of packStrings) {
	const label = value.replace(/\{pack\}/g, '').replace(/\s+/g, ' ').trim();
	const first = /\bpacks?\b/i.exec(label);
	if (!first) continue;
	if (!/\b(?:Auditpad|[Qq]uestion) $/.test(label.slice(0, first.index))) unnamed.push(key);
}
check(!unnamed.length, `pack labels name the product or a question pack ${unnamed.join(', ')}`);

const leakedLiterals = [];
Object.entries(ScannerContent.CATALOGUE).forEach(([key, value]) => {
	if (value.length < 12 || /\{[a-zA-Z]/.test(value)) return;
	productSources.forEach(({ file, source }) => {
		if (source.includes(value)) leakedLiterals.push(`${key} in ${path.relative(ROOT, file)}`);
	});
});
check(leakedLiterals.length === 0, `catalogue strings are not duplicated as consumer literals${leakedLiterals.length ? `: ${leakedLiterals.join(', ')}` : ''}`);

check(ScannerContent.text('guided.na.note', { phrase: 'video' }) === 'The tester checked the sample and found no video to assess.', 'interpolation resolves a declared token');

let missingKeyRejected = false;
try { ScannerContent.text('guided.missing'); } catch (error) { missingKeyRejected = /Unknown Scanner content key/.test(error.message); }
check(missingKeyRejected, 'an unknown runtime content key is rejected');

let missingTokenRejected = false;
try { ScannerContent.text('guided.na.note'); } catch (error) { missingTokenRejected = /requires phrase/.test(error.message); }
check(missingTokenRejected, 'a missing interpolation token is rejected');

// Every load-order comparison first pins the catalogue's presence: a
// missing entry gives indexOf -1, which sorts before everything and would
// pass the ordering check with the catalogue not loaded at all.
const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
check(worker.indexOf("'/shared/copy.js'") !== -1
	&& orderedIn(worker, "'/shared/copy.js'", "'/shared/recommendations.js'")
	&& orderedIn(worker, "'/shared/copy.js'", "'/shared/guided.js'"), 'worker loads the catalogue before every dependent consumer');
// Assert the ordering property rather than the exact list: the card bundle
// also carries the shared palette now, and a literal match would fail on any
// future addition without the load order actually being wrong.
const cardFiles = (worker.match(/const CARD_FILES = \[([^\]]*)\]/) || [, ''])[1];
check(cardFiles.indexOf("'shared/copy.js'") !== -1
	&& orderedIn(cardFiles, "'shared/copy.js'", "'content/card.js'"),
	'on-page card injection loads the catalogue first');
const panelHtml = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
check(panelHtml.indexOf('../shared/copy.js') !== -1
	&& orderedIn(panelHtml, '../shared/copy.js', '../shared/recommendations.js')
	&& orderedIn(panelHtml, '../shared/copy.js', '../shared/guided.js'), 'panel loads the catalogue before every dependent consumer');

/* Instructions carry the means, not just the destination. A line that tells
   the auditor to do something "in the panel" is read on the on-page card,
   where the panel is not visible and the only way to it is the card's own
   Open panel button — so naming the panel without naming that control leaves
   the instruction unactionable. The pattern is "use Open panel above".

   Scoped to the guided lines the card actually renders or announces: a
   Scanning-view string that mentions the panel is already in the panel. */
const CARD_FACING_PREFIXES = ['guided.na.', 'guided.recording.'];
const PANEL_MENTION = /\b(?:in|from|to) the panel\b|\bopen the Auditpad Scanner panel\b/i;
const unactionable = Object.entries(ScannerContent.CATALOGUE)
	.filter(([key]) => CARD_FACING_PREFIXES.some(prefix => key.startsWith(prefix)))
	.filter(([, value]) => PANEL_MENTION.test(value) && !/use Open panel above/.test(value))
	.map(([key]) => key);
check(unactionable.length === 0,
	`every card-facing catalogue line that names the panel names the way to it${unactionable.length ? `: ${unactionable.join(', ')}` : ''}`);


/* The catalogue holds user-facing text and nothing else: a design note beside
   a string is a note a copy reviewer cannot tell from copy, and it is not
   swept by the rename sweep. Rationale lives in docs/DESIGN_DECISIONS.md or
   beside the assertion that pins it here. The file's own header (the block
   before the module wrapper) is its contract and is allowed. */
const catalogueSource = fs.readFileSync(path.join(ROOT, 'shared', 'copy.js'), 'utf8');
const catalogueBody = catalogueSource.slice(catalogueSource.indexOf('(function'));
const catalogueComments = catalogueBody.split('\n')
	.map((line, index) => ({ line, number: index + 1 }))
	.filter(({ line }) => /^\s*(?:\/\/|\/\*)/.test(line))
	.map(({ line, number }) => `${number}: ${line.trim()}`);
check(catalogueBody.length > 0, 'the catalogue source has a module wrapper to scan below');
check(catalogueComments.length === 0, `the catalogue carries no comment below its header${catalogueComments.length ? `: ${catalogueComments.join(' | ')}` : ''}`);

// Sentence-shaped literals in the Scanner sources belong to the copy
// owner, shared/copy.js. The counts below are a ratchet: the number may
// only fall. A file that gains a sentence outside the owner fails, and a
// file that loses one prints the lower number so the bound can be tightened
// deliberately rather than absorbed. A sentence-shaped
// literal is one that starts with a capital letter, has at least four
// words and reads as prose (two lower-case words in a row).
const SENTENCE_SHAPED = /^[A-Z][a-z]/;
function sentenceLiterals(file) {
	const source = fs.readFileSync(file, 'utf8');
	const hits = [];
	if (file.endsWith('.html')) {
		for (const match of source.matchAll(/>([^<>{}]{12,})</g)) hits.push(match[1].trim());
	} else {
		const code = stripJsComments(source);
		for (const match of code.matchAll(/(?<!\w)(['"`])((?:(?!\1)[^\\\n]|\\.){12,}?)\1/g)) hits.push(match[2]);
	}
	return hits.filter(text => SENTENCE_SHAPED.test(text) && text.split(/\s+/).length >= 4 && /[a-z]{2} [a-z]{2}/.test(text));
}
// A hint names the action to take. Copy that narrates what the product does
// with what it already holds tells the reader nothing they can act on.
{
	const NARRATION_PATTERNS = [
		{ name: 'routing narration', re: /\b(?:is|are|was|were)\s+(?:already\s+|automatically\s+|only\s+)?(?:excluded|recorded|marked as|filled in|left out|counted|published as|governed by)\b/i },
		{ name: 'reassurance about what the product will not do', re: /\b(?:does|do|will)\s+not\s+(?:change|block|stop|ask|affect)\b/i },
		{ name: 'field-population narration', re: /\bFilled in from\b|\bLists the\b|\bUsed to fill\b|\b(?:refreshes|restates|populates)\b/i },
		{ name: 'point-in-time product note', re: /\bnow lives\b|\bstays available\b/i },
	];
	const narrating = [];
	const panelSource = sourceByConsumer.panel;
	const hintLiterals = Array.from(
		panelSource.matchAll(/class="(?:helper-note|hint-text|empty-note|card-status)"[^>]*>([^<>{}$]{12,})</g),
		match => ['sidepanel.js', match[1].replace(/\s+/g, ' ').trim()],
	);
	const catalogueValues = Object.entries(ScannerContent.CATALOGUE)
		.filter(([, value]) => typeof value === 'string')
		.map(([key, value]) => [`copy.js ${key}`, value]);
	[...hintLiterals, ...catalogueValues].forEach(([where, text]) => {
		NARRATION_PATTERNS.forEach(pattern => {
			if (pattern.re.test(text)) narrating.push(`${where} [${pattern.name}]: ${text}`);
		});
	});
	check(hintLiterals.length > 5, `the panel exposes hint literals to check (${hintLiterals.length} found)`);
	check(narrating.length === 0, `no panel hint or catalogue string narrates the mechanism instead of naming an action${narrating.length ? `: ${narrating.join(' | ')}` : ''}`);
}

// A string that names a failure and stops is a dead end: the reader is told
// what broke and given no way out. Every failure and empty-result string
// carries a remedy — a clause after the dash, or a second sentence naming
// what to do next.
{
	const REMEDY_KEYS = /^error\.|\.failed$|\.none$/;
	const withoutRemedy = [];
	const longSentences = [];
	Object.entries(ScannerContent.CATALOGUE).forEach(([key, value]) => {
		if (typeof value !== 'string') return;
		const text = value.trim();
		if (REMEDY_KEYS.test(key)) {
			const hasDashClause = /\s–\s\S/.test(text);
			const hasSecondSentence = text.split(/(?<=[.!?])\s+/).filter(Boolean).length > 1;
			if (!hasDashClause && !hasSecondSentence) withoutRemedy.push(`${key}: ${text}`);
		}
		text.split(/(?<=[.!?])\s+/).forEach(sentence => {
			const words = sentence.trim().split(/\s+/).filter(Boolean).length;
			if (words > 25) longSentences.push(`${key} (${words} words): ${sentence.trim()}`);
		});
	});
	check(withoutRemedy.length === 0, `every failure and empty-result string names a remedy${withoutRemedy.length ? `: ${withoutRemedy.join(' | ')}` : ''}`);
	check(longSentences.length === 0, `no catalogue string carries a sentence of more than 25 words${longSentences.length ? `: ${longSentences.join(' | ')}` : ''}`);
}

const LITERAL_BUDGETS = [
	{ file: 'sidepanel/sidepanel.js', budget: 143 },
	{ file: 'content/card.js', budget: 22 },
	{ file: 'sidepanel/sidepanel.html', budget: 76 },
];
// The budget is an upper bound, never an equality: an exact ratchet turns a
// copy cut red, so trimming a hint would have to be paid for with a new one.
LITERAL_BUDGETS.forEach(({ file, budget }) => {
	const found = sentenceLiterals(path.join(ROOT, file));
	check(found.length <= budget, `${file} holds no more than ${budget} sentence-shaped literals outside the catalogue${found.length > budget ? `: ${found.length} found, for example ${found.slice(0, 5).map(text => JSON.stringify(text.slice(0, 60))).join(', ')}` : ''}`);
	if (found.length < budget) console.log(`  NOTE ${file} now holds ${found.length}; lower its budget to ${found.length} to keep the bound tight`);
});

if (failures) {
	console.error(`\n${failures} content-catalogue smoke check(s) failed.`);
	process.exit(1);
}

console.log('\nAll content-catalogue checks passed.');
process.exit(0);
