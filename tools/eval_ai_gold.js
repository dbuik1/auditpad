#!/usr/bin/env node
/* Auditpad – score AI drafts against gold items, on this machine.

   For development. Reads gold items for every writing feature that follows
   the AI writing style – in the Workbench and in the Scanner – from a
   directory, builds each request through the same assembly the products
   use (workbench-ai-style.js and the shared client in fettle-ai.js), asks
   an OpenAI-compatible service for a draft, and scores the draft against the
   human wording in the gold item:

   - whether the reply passed the feature's own check;
   - how far it conforms to the writing style's directives;
   - how many house-style issues, and how many breaches of the style's
     mechanical limits, the reply held before any repair;
   - its length against the human wording;
   - its similarity to the human wording – word and word-pair F1 and a
     longest-common-subsequence F1 – computed here, with no second service.

   `--style neutral` scores the built-in style and `--style pack` the team's,
   so the two runs can be compared. `--mode` names the writing mode the
   requests are made under: under `proofread` a drafting feature is not
   offered, so its items are counted and not sent, and a feature with a
   proofread variant is asked for that variant. Otherwise a gold item's
   `tags.scope` picks the variant.

   A summary reply is read whole: each paragraph's wording and the keys of
   the entries it describes, the keys it leaves uncovered, and, where the
   summary is drafted in parts, whether this part was to write the opening.

   A gold item is audit wording. Each one is SENT to the service named by
   --base-url. Use a service you control, and do not point this at one you
   would not send an audit to. The report holds ids and numbers only and is
   written under local/, which git ignores; nothing this command prints or
   writes carries a word of a gold item or of a draft.

   The key comes from the FETTLE_AI_KEY environment variable and is never
   printed, logged or written. It is never read from the command line. Plain
   http is refused unless the address is this machine's own.

   Run: node tools/eval_ai_gold.js --base-url <address> --model <name>
        [--style neutral|pack] [--style-doc <style.json>]…
        [--prompt-doc <organisation.json>] [--mode house-style|proofread]
        [--dir local/gold] [--out local/eval/<name>.json]
        [--feature <id>] [--limit <items per feature>]

   A gold file is a JSON array of items, or an object holding them under
   `exemplars` or `items`. An item needs `id`, `feature`, `input` (the
   feature's context fields) and the human wording under `output` or `ideal`,
   in the feature's own reply shape.

   --prompt-doc names an organisation AI settings document. Its prompt
   overrides replace Auditpad's task texts for the features they name, and
   each item is still scored against the same gold wording and held to the
   same reply check, so a run with it and a run without it compare one
   prompt with the other. The report records the prompt each item used.

   Exit codes: 0 scored, 1 a refusal or nothing to score, 2 usage. */
'use strict';

const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
const FettleAi = require(path.join(REPO, 'app', 'fettle-ai.js'));
const WorkbenchAiStyle = require(path.join(REPO, 'app', 'workbench-ai-style.js'));
const FettleAiExemplars = require(path.join(REPO, 'app', 'ai-exemplars.js'));
const Overlay = require(path.join(REPO, 'tools', 'fettle-overlay.js'));

const KEY_VARIABLE = 'FETTLE_AI_KEY';
const REPORT_FORMAT = 'fettle-ai-eval';
const REPORT_VERSION = 2;
// The length limit and temperature each feature is asked with, as the
// product that runs it asks.
const BUDGETS = Object.freeze({
	'summary-draft': Object.freeze({ maxTokens: 4000, temperature: 0.4 }),
	'finding-description-draft': Object.freeze({ maxTokens: 800, temperature: 0.3 }),
	'action-point-phrasing': Object.freeze({ maxTokens: 250, temperature: 0.2 }),
	'statement-issue-description': Object.freeze({ maxTokens: 350, temperature: 0.3 }),
	'statement-narrative-draft': Object.freeze({ maxTokens: 600, temperature: 0.4 }),
	'criterion-prose-polish': Object.freeze({ maxTokens: 1600, temperature: 0.2 }),
	'action-point-theme-merge': Object.freeze({ maxTokens: 1000, temperature: 0 }),
	'retest-changelog-draft': Object.freeze({ maxTokens: 900, temperature: 0.3 }),
	'report-proofread': Object.freeze({ maxTokens: 2400, temperature: 0 }),
	'scanner-prose-draft': Object.freeze({ maxTokens: 600, temperature: 0.3 }),
	'recommendation-draft': Object.freeze({ maxTokens: 250, temperature: 0.3 }),
});
// The styled features this tool scores: those it holds a request budget for.
const SCORED_FEATURES = Object.freeze(WorkbenchAiStyle.FEATURES.filter(feature => BUDGETS[feature]));

const USAGE = 'Usage: node tools/eval_ai_gold.js --base-url <address> --model <name>\n'
	+ '       [--style neutral|pack] [--style-doc <style.json>]… [--prompt-doc <organisation.json>] [--mode house-style|proofread]\n'
	+ '       [--dir local/gold] [--out local/eval/<name>.json] [--feature <id>] [--limit <items per feature>]\n'
	+ `Set ${KEY_VARIABLE} to the service key. Each gold item is sent to the service named by --base-url.`;

class Refusal extends Error {
	constructor(message, code) {
		super(message);
		this.exitCode = code || 1;
	}
}

// ---- the command line -----------------------------------------------------

function parseArgs(argv) {
	const options = { style: 'neutral', styleDocs: [], promptDoc: '', mode: 'house-style', dir: path.join('local', 'gold'), out: '', feature: '', limit: 0, baseUrl: '', model: '' };
	if (argv.some(argument => /^--?(key|api-?key|token|secret)(=|$)/i.test(argument))) {
		throw new Refusal(`This command does not take the key on the command line. Set ${KEY_VARIABLE} instead.`, 2);
	}
	const names = { '--base-url': 'baseUrl', '--model': 'model', '--style': 'style', '--dir': 'dir', '--out': 'out', '--feature': 'feature', '--limit': 'limit', '--style-doc': 'styleDocs', '--prompt-doc': 'promptDoc', '--mode': 'mode' };
	for (let index = 0; index < argv.length; index += 1) {
		const [flag, inline] = argv[index].split(/=(.*)/s);
		const name = names[flag];
		if (!name) throw new Refusal(USAGE, 2);
		const value = inline !== undefined ? inline : argv[index += 1];
		if (value === undefined || value === '') throw new Refusal(USAGE, 2);
		if (name === 'styleDocs') options.styleDocs.push(value);
		else if (name === 'limit') options.limit = Number(value);
		else options[name] = value;
	}
	if (!options.baseUrl || !options.model) throw new Refusal(USAGE, 2);
	if (!['neutral', 'pack'].includes(options.style)) throw new Refusal('--style must be neutral or pack.', 2);
	if (!FettleAi.WRITING_MODES.includes(options.mode)) throw new Refusal(`--mode must be one of: ${FettleAi.WRITING_MODES.join(', ')}.`, 2);
	if (!Number.isInteger(options.limit) || options.limit < 0) throw new Refusal('--limit must be a whole number.', 2);
	if (options.feature && !SCORED_FEATURES.includes(options.feature)) {
		throw new Refusal(`--feature must be one of: ${SCORED_FEATURES.join(', ')}.`, 2);
	}
	return options;
}

function checkedBaseUrl(text) {
	let url;
	try {
		url = new URL(text);
	} catch (error) {
		throw new Refusal('--base-url is not a web address. Give the service address, such as https://ai.example.test/v1.');
	}
	if (url.username || url.password) throw new Refusal('--base-url must not carry a user name or a password.');
	// The Workbench's own rule decides which addresses may receive the key,
	// so an address the product accepts is accepted here too.
	const verdict = FettleAi.modelListAddress(text);
	if (verdict === 'ok') return text;
	if (verdict === 'insecure') throw new Refusal('Plain http is accepted only for a service on this machine. Use an https address.');
	throw new Refusal('--base-url is not a web address. Give the service address, such as https://ai.example.test/v1.');
}

function insideLocal(root, target) {
	const local = path.resolve(root, 'local');
	const relative = path.relative(local, path.resolve(root, target));
	return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
}

// ---- the style ------------------------------------------------------------

function readJson(file, label) {
	let text;
	try {
		text = fs.readFileSync(file, 'utf8');
	} catch (error) {
		throw new Refusal(`${label} ${file} could not be read.`);
	}
	try {
		return JSON.parse(text);
	} catch (error) {
		throw new Refusal(`${label} ${file} is not valid JSON.`);
	}
}

// The team's style is the AI writing style documents the team bundle is
// built from, unless --style-doc names others. The bundle input list is
// team/bundle-inputs.json in the repository, else in the private overlay;
// its paths are relative to its own folder.
function packStyleDocuments(root, named, env) {
	const files = named.length ? named.map(file => path.resolve(root, file)) : (() => {
		const manifestPath = Overlay.privateFile('team/bundle-inputs.json', { env, root })
			|| path.join(root, 'team', 'bundle-inputs.json');
		const manifest = readJson(manifestPath, 'The bundle input list');
		const bundles = (manifest && manifest.bundles) || {};
		return Object.keys(bundles)
			.reduce((all, key) => all.concat(((bundles[key] || {}).inputs || []).filter(entry => entry && entry.kind !== 'overlay').map(entry => entry.path)), [])
			.map(file => path.resolve(path.dirname(manifestPath), file));
	})();
	const documents = [];
	files.forEach(file => {
		const parsed = readJson(file, 'The team document');
		(Array.isArray(parsed) ? parsed : [parsed]).forEach(document => {
			if (document && document.schema === WorkbenchAiStyle.STYLE_SCHEMA) documents.push(document);
		});
	});
	if (!documents.length) throw new Refusal('No AI writing style document was found for --style pack. Name one with --style-doc.');
	return documents;
}

function styleFor(root, options, env) {
	if (options.style === 'neutral') return WorkbenchAiStyle.NEUTRAL_STYLE;
	const composed = WorkbenchAiStyle.composeStyles(packStyleDocuments(root, options.styleDocs, env));
	if (!composed.ok) throw new Refusal(`The AI writing style is invalid: ${composed.errors.join('; ')}`);
	return composed.style;
}

// The organisation document whose prompt overrides a run uses, checked by
// the products' own validator, or null with none named.
function promptDocumentFor(root, options) {
	if (!options.promptDoc) return null;
	const document = readJson(path.resolve(root, options.promptDoc), 'The organisation AI settings document');
	const checked = WorkbenchAiStyle.validateOrganisationDocument(document);
	if (!checked.ok) throw new Refusal(`The organisation AI settings document is refused: ${checked.errors.join('; ')}`);
	return document;
}

// ---- the gold items -------------------------------------------------------

function loadGold(directory) {
	if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
		throw new Refusal(`The gold directory ${directory} does not exist.`);
	}
	const items = [];
	fs.readdirSync(directory).filter(name => name.endsWith('.json')).sort().forEach(name => {
		const parsed = readJson(path.join(directory, name), 'The gold file');
		const list = Array.isArray(parsed) ? parsed : (parsed && (parsed.exemplars || parsed.items)) || [];
		(Array.isArray(list) ? list : []).forEach(item => {
			const human = item && (item.output || item.ideal);
			if (!item || !SCORED_FEATURES.includes(item.feature) || !item.input || !human || !String(item.id || '')) return;
			items.push({ id: String(item.id), feature: item.feature, input: item.input, human, tags: item.tags || {} });
		});
	});
	return items;
}

// ---- measures, all computed here ------------------------------------------

function tokens(text) {
	return String(text || '').toLowerCase().replace(/’/g, "'").match(/[a-z0-9]+(?:'[a-z]+)?/g) || [];
}

function wordCount(text) {
	return tokens(text).length;
}

function sentences(text) {
	return String(text || '').split(/(?<=[.!?])\s+/).map(part => part.trim()).filter(Boolean);
}

function ngramCounts(list, size) {
	const counts = new Map();
	for (let index = 0; index + size <= list.length; index += 1) {
		const gram = list.slice(index, index + size).join(' ');
		counts.set(gram, (counts.get(gram) || 0) + 1);
	}
	return counts;
}

function f1(shared, produced, wanted) {
	if (!shared || !produced || !wanted) return 0;
	const precision = shared / produced;
	const recall = shared / wanted;
	return (2 * precision * recall) / (precision + recall);
}

function ngramF1(candidate, reference, size) {
	const a = ngramCounts(candidate, size);
	const b = ngramCounts(reference, size);
	let shared = 0;
	a.forEach((count, gram) => { shared += Math.min(count, b.get(gram) || 0); });
	return f1(shared, Math.max(0, candidate.length - size + 1), Math.max(0, reference.length - size + 1));
}

function longestCommonSubsequence(a, b) {
	let previous = new Array(b.length + 1).fill(0);
	for (let i = 1; i <= a.length; i += 1) {
		const current = [0];
		for (let j = 1; j <= b.length; j += 1) {
			current[j] = a[i - 1] === b[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
		}
		previous = current;
	}
	return previous[b.length];
}

function similarity(candidateText, referenceText) {
	const candidate = tokens(candidateText);
	const reference = tokens(referenceText);
	return {
		unigramF1: ngramF1(candidate, reference, 1),
		bigramF1: ngramF1(candidate, reference, 2),
		rougeL: f1(longestCommonSubsequence(candidate, reference), candidate.length, reference.length),
	};
}

// A summary paragraph arrives as its wording and the keys of the entries it
// describes. Human wording written before paragraphs named their keys holds
// the wording alone, and is read with no keys.
function summaryParagraphObjects(output) {
	return (Array.isArray(output && output.paragraphs) ? output.paragraphs : [])
		.map(paragraph => {
			const keyed = !!paragraph && typeof paragraph === 'object';
			return {
				text: String((keyed ? paragraph.text : paragraph) || '').trim(),
				entryKeys: keyed && Array.isArray(paragraph.entry_keys) ? paragraph.entry_keys.map(String) : null,
			};
		})
		.filter(paragraph => paragraph.text);
}

function summaryParagraphs(output) {
	return summaryParagraphObjects(output).map(paragraph => paragraph.text);
}

const trimmed = value => String(value || '').trim();

// Each separate piece of wording a reply holds, in its reply shape: one per
// paragraph, list item, theme group or suggested correction.
function outputPieces(feature, output) {
	if (!output || typeof output !== 'object') return [];
	let pieces;
	if (feature === 'summary-draft') pieces = summaryParagraphs(output);
	else if (feature === 'finding-description-draft' || feature === 'scanner-prose-draft') pieces = [output.description];
	else if (feature === 'statement-issue-description') pieces = [output.plan_sentence || output.public_sentence];
	else if (feature === 'statement-narrative-draft') pieces = Array.isArray(output.items) ? output.items : [output.paragraph];
	else if (feature === 'action-point-theme-merge') pieces = (output.groups || []).map(group => [group && group.label, group && group.shared_fix].map(trimmed).filter(Boolean).join(': '));
	else if (feature === 'retest-changelog-draft') pieces = [output.entry];
	else if (feature === 'report-proofread') pieces = (output.issues || []).map(issue => issue && issue.suggested_text);
	else if (feature === 'recommendation-draft') pieces = [output.recommendation];
	else pieces = [output.rewritten];
	return pieces.map(trimmed).filter(Boolean);
}

function outputText(feature, output) {
	return outputPieces(feature, output).join(feature === 'summary-draft' ? '\n\n' : '\n');
}

const CRITERION_NUMBER = /\b[1-4]\.\d\.\d{1,2}\b/;
const TALLY = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several dozen)\s+(?:\w+\s+)?(pages?|checks?|issues?|problems?|findings?|failures?|criteria|criterion)\b/i;
const RANKING = /\b(worst|most serious|most severe|most important|most urgent|highest priority|critical)\b/i;
const FIX_WORDING = /\b(should|must|recommend\w*|ought to|needs? to|would (?:resolve|fix|give|bring))\b/i;
const HEDGE = /\b(did not appear|does not appear|appear(?:s|ed)? to|seem(?:s|ed)? to|did not seem)\b/i;
const STATEMENT = /accessibility statement/i;

// Each check is a property the style's directives ask of a reply. The same
// checks are run over the human wording, so a low score can be read against
// what the human wording itself does.
function structuralChecks(feature, output, input, style, variant) {
	const directives = style.directives;
	const checks = {};
	const sent = input || {};
	if (feature === 'summary-draft') {
		const d = directives.summary;
		const objects = summaryParagraphObjects(output);
		const paragraphs = objects.map(paragraph => paragraph.text);
		const text = paragraphs.join(' ');
		// A later part of a summary drafted in parts has no opening to write.
		const opening = !(sent.draftPart && sent.draftPart.writeOpening === false);
		checks.paragraphCount = paragraphs.length >= (opening ? 2 : 1) && paragraphs.length <= d.maxParagraphs;
		// The keys: every key named is one that was sent, and every entry sent
		// is described by a paragraph or named as left uncovered.
		if (objects.length && objects.every(paragraph => paragraph.entryKeys)) {
			const sentKeys = new Set((sent.failingCriteria || []).map(entry => entry && entry.key).filter(Boolean));
			const described = objects.reduce((all, paragraph) => all.concat(paragraph.entryKeys), []);
			const uncovered = Array.isArray(output.uncovered_entry_keys) ? output.uncovered_entry_keys.map(String) : [];
			const themed = (Array.isArray(output.themes) ? output.themes : []).reduce((all, theme) => all.concat((theme && theme.entry_keys) || []), []);
			checks.namesOnlySentEntries = described.concat(uncovered, themed).every(key => sentKeys.has(key));
			checks.accountsForEveryEntry = Array.from(sentKeys).every(key => described.includes(key) || uncovered.includes(key));
			if (d.shape === 'per-area' && opening) checks.openingNamesNoEntry = objects[0].entryKeys.length === 0;
		}
		if (d.shape === 'per-area') {
			if (opening) checks.framingSentenceFirst = paragraphs.length > 0 && sentences(paragraphs[0]).length === 1;
			checks.shortParagraphs = paragraphs.slice(opening ? 1 : 0).every(paragraph => sentences(paragraph).length <= 3);
			checks.noCriterionNumber = !CRITERION_NUMBER.test(text);
		} else {
			checks.paragraphLength = paragraphs.every(paragraph => wordCount(paragraph) >= 40 && wordCount(paragraph) <= 120);
		}
		if (!d.counts) checks.noCounts = !TALLY.test(text);
		if (d.order === 'report') checks.noRanking = !RANKING.test(text);
		if (d.statementLast && (input.failingCriteria || []).some(entry => STATEMENT.test(`${entry.title} ${(entry.wording || []).join(' ')}`))) {
			const mentions = paragraphs.map(paragraph => STATEMENT.test(paragraph));
			checks.statementLast = mentions.length > 0 && mentions[mentions.length - 1] && !mentions.slice(0, -1).some(Boolean);
		}
		checks.noFixWording = !/\b(should|must|recommend\w*|ought to|needs? to)\b/i.test(text);
		return checks;
	}
	if (feature === 'finding-description-draft') {
		const d = directives.finding;
		const text = String(output.description || '').trim();
		const count = sentences(text).length;
		checks.sentenceCount = count >= 1 && count <= d.maxSentences;
		checks.noCriterionNumber = !CRITERION_NUMBER.test(text);
		if (!d.fixHint) checks.noFixWording = !FIX_WORDING.test(text);
		if (!d.hedgedObservation) checks.noHedge = !HEDGE.test(text);
		checks.noScreenshotUnlessAttached = input.screenshotPresent === true || !/screenshot/i.test(text);
		return checks;
	}
	// A statement reply is read by the shape it came back in: each variant of
	// a statement feature has its own.
	if (feature === 'statement-issue-description') {
		const text = outputText(feature, output);
		checks.oneSentence = sentences(text).length === 1;
		checks.noCriterionNumber = !CRITERION_NUMBER.test(text);
		if (output.plan_sentence) checks.opensWithWePlanTo = /^We plan to\b/.test(text);
		else checks.wordLimit = wordCount(text) > 0 && wordCount(text) <= directives.statementIssue.maxWords;
		return checks;
	}
	if (feature === 'statement-narrative-draft') {
		const d = directives.statementNarrative;
		const text = outputText(feature, output);
		checks.noCriterionNumber = !CRITERION_NUMBER.test(text);
		if (Array.isArray(output.items)) {
			const items = output.items.map(item => String(item || '').trim()).filter(Boolean);
			checks.itemCount = items.length >= 1 && items.length <= d.maxItems;
			checks.itemLength = items.every(item => wordCount(item) <= d.itemMaxWords);
		} else {
			checks.written = wordCount(text) > 0;
		}
		return checks;
	}
	if (feature === 'scanner-prose-draft') {
		const d = directives.finding;
		const wording = outputText(feature, output);
		const count = sentences(wording).length;
		checks.sentenceCount = count >= 1 && count <= d.maxSentences;
		checks.noMarkup = !/[<>]/.test(wording);
		if (!d.fixHint) checks.noFixWording = !FIX_WORDING.test(wording);
		if (!d.hedgedObservation) checks.noHedge = !HEDGE.test(wording);
		return checks;
	}
	if (feature === 'report-proofread') {
		// A correction mends wording the auditor wrote, so what it quotes was sent.
		const sentText = JSON.stringify(sent);
		const issues = Array.isArray(output.issues) ? output.issues : [];
		checks.quotesSentWording = issues.every(issue => issue && trimmed(issue.offending_text) && sentText.includes(JSON.stringify(trimmed(issue.offending_text)).slice(1, -1)));
		return checks;
	}
	if (feature === 'action-point-theme-merge') {
		const groups = Array.isArray(output.groups) ? output.groups : [];
		checks.everyGroupLabelled = groups.every(group => group && trimmed(group.label));
		checks.groupsJoinSeveral = groups.every(group => group && Array.isArray(group.indices) && group.indices.length >= 2);
		return checks;
	}
	// A proofread is held to the wording the auditor wrote, and a rewrite of
	// it or a changelog entry only to being written.
	const proofread = WorkbenchAiStyle.variantOf(feature, variant) === WorkbenchAiStyle.PROOFREAD_VARIANT;
	if (proofread || feature === 'criterion-prose-polish' || feature === 'retest-changelog-draft') {
		checks.written = wordCount(outputText(feature, output)) > 0;
		return checks;
	}
	const d = directives.actionPoint;
	const wording = outputText(feature, output);
	checks.oneSentence = sentences(wording).length === 1;
	checks.wordLimit = wordCount(wording) > 0 && wordCount(wording) <= d.maxWords;
	checks.opensWithCapitalisedVerb = /^[A-Z][a-z]+\b/.test(wording);
	if (d.opening !== 'ensure-goal') checks.namesTheChange = !/^Ensure\b/.test(wording);
	return checks;
}

// The two counts taken before any repair: the house-style issues the reply
// check would repair or note, and the breaches of the style's mechanical
// limits across every piece of wording the reply holds.
function styleCounts(feature, data, context, style, variant) {
	const issues = WorkbenchAiStyle.repairHouseStyle(feature, data, context).repairs.length;
	const breaches = outputPieces(feature, data)
		.reduce((total, piece) => total + WorkbenchAiStyle.styleBreaches(feature, piece, style, variant, context).length, 0);
	return { houseStyleIssues: issues, styleBreaches: breaches };
}

function conformance(checks) {
	const names = Object.keys(checks);
	return names.length ? names.filter(name => checks[name]).length / names.length : 0;
}

function mean(list) {
	const numbers = list.filter(value => typeof value === 'number' && Number.isFinite(value));
	return numbers.length ? numbers.reduce((total, value) => total + value, 0) / numbers.length : null;
}

function rounded(value) {
	return typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
}

// ---- one item -------------------------------------------------------------

// Null where the writing mode offers the item's feature nothing.
function requestFor(item, style, mode, organisation) {
	const entry = FettleAi.featureById(item.feature);
	const declared = entry.sends.filter(field => !FettleAi.SUPPLEMENT_FIELDS.includes(field));
	const input = {};
	declared.forEach(field => { if (Object.prototype.hasOwnProperty.call(item.input, field)) input[field] = item.input[field]; });
	return WorkbenchAiStyle.assemble(item.feature, {
		context: input,
		style,
		builtIn: FettleAiExemplars.EXEMPLARS,
		query: { areas: item.tags.areas, criteria: item.tags.criteria },
		// A feature with several variants drafts one; the item's scope says
		// which, unless the mode asks for the proofread variant.
		variant: item.tags.scope,
		mode,
		// A gold item is never one of its own examples.
		excludeIds: [item.id],
		prompts: { organisation: organisation || null, choices: {} },
	});
}

async function scoreItem(item, style, client, mode, organisation) {
	const assembled = requestFor(item, style, mode, organisation);
	if (!assembled) return { id: item.id, feature: item.feature, offered: false };
	const variant = assembled.variant;
	const humanText = outputText(item.feature, item.human);
	const humanAbstained = item.human.uncertain === true;
	const row = {
		id: item.id,
		feature: item.feature,
		offered: true,
		variant,
		prompt: assembled.promptRef,
		exemplarIds: assembled.exemplarIds,
		humanWords: wordCount(humanText),
		humanAbstained,
		humanConformance: humanAbstained ? null : rounded(conformance(structuralChecks(item.feature, item.human, assembled.context, style, variant))),
	};
	const budget = BUDGETS[item.feature];
	const result = await client.complete({
		feature: item.feature,
		context: assembled.context,
		system: FettleAi.systemPrompt(assembled.system),
		user: FettleAi.wrapUntrusted('AUDIT-DATA', JSON.stringify(assembled.context)),
		supplements: assembled.supplements,
		style: assembled.styleRef,
		prompt: assembled.promptRef,
		mode: assembled.mode,
		schema: assembled.schema,
		schemaName: item.feature,
		maxTokens: budget.maxTokens,
		temperature: budget.temperature,
	});
	if (!result || !result.ok) return Object.assign(row, { answered: false, error: String((result && result.code) || 'bad-response') });
	const data = result.data || {};
	const abstained = data.uncertain === true;
	const wording = outputText(item.feature, data);
	const checks = abstained ? {} : structuralChecks(item.feature, data, assembled.context, style, variant);
	const counts = abstained ? { houseStyleIssues: null, styleBreaches: null } : styleCounts(item.feature, data, assembled.context, style, variant);
	const scores = abstained || humanAbstained || !wording || !humanText ? {} : similarity(wording, humanText);
	return Object.assign(row, {
		answered: true,
		abstained,
		verified: abstained ? null : !!assembled.verify(data),
		checks,
		conformance: abstained ? null : rounded(conformance(checks)),
		houseStyleIssues: counts.houseStyleIssues,
		styleBreaches: counts.styleBreaches,
		words: wordCount(wording),
		lengthRatio: abstained || !row.humanWords ? null : rounded(wordCount(wording) / row.humanWords),
		unigramF1: rounded(scores.unigramF1),
		bigramF1: rounded(scores.bigramF1),
		rougeL: rounded(scores.rougeL),
		promptTokens: result.usage ? result.usage.promptTokens : null,
	});
}

function aggregate(rows) {
	const out = {};
	SCORED_FEATURES.forEach(feature => {
		const all = rows.filter(row => row.feature === feature);
		if (!all.length) return;
		const list = all.filter(row => row.offered);
		const answered = list.filter(row => row.answered);
		const written = answered.filter(row => !row.abstained);
		const failed = {};
		written.forEach(row => Object.keys(row.checks || {}).forEach(name => {
			if (!failed[name]) failed[name] = { passed: 0, of: 0 };
			failed[name].of += 1;
			if (row.checks[name]) failed[name].passed += 1;
		}));
		out[feature] = {
			items: all.length,
			notOffered: all.length - list.length,
			answered: answered.length,
			abstained: answered.filter(row => row.abstained).length,
			passedOwnCheck: written.filter(row => row.verified).length,
			written: written.length,
			conformance: rounded(mean(written.map(row => row.conformance))),
			houseStyleIssues: written.reduce((total, row) => total + (row.houseStyleIssues || 0), 0),
			styleBreaches: written.reduce((total, row) => total + (row.styleBreaches || 0), 0),
			humanConformance: rounded(mean(list.map(row => row.humanConformance))),
			lengthRatio: rounded(mean(written.map(row => row.lengthRatio))),
			unigramF1: rounded(mean(written.map(row => row.unigramF1))),
			bigramF1: rounded(mean(written.map(row => row.bigramF1))),
			rougeL: rounded(mean(written.map(row => row.rougeL))),
			checks: failed,
		};
	});
	return out;
}

function show(value) {
	return value === null || value === undefined ? '–' : String(value);
}

// ---- the run --------------------------------------------------------------

async function run(argv, environment) {
	const settings = environment || {};
	const root = settings.root || REPO;
	const env = settings.env || process.env;
	const log = settings.log || (line => console.log(line));
	const options = parseArgs(argv);
	const baseUrl = checkedBaseUrl(options.baseUrl);
	const key = String(env[KEY_VARIABLE] || '');
	if (!key) throw new Refusal(`No key was supplied. Set ${KEY_VARIABLE}, then run the command again.`);
	const started = (settings.now || (() => new Date()))();
	const outPath = options.out || path.join('local', 'eval', `${started.toISOString().replace(/[:.]/g, '-')}-${options.style}-${options.mode}.json`);
	if (!insideLocal(root, outPath)) throw new Refusal('The report can only be written under local/. Give --out a path inside it.');
	const style = styleFor(root, options, env);
	const organisation = promptDocumentFor(root, options);
	let items = loadGold(path.resolve(root, options.dir));
	if (options.feature) items = items.filter(item => item.feature === options.feature);
	if (options.limit) {
		const seen = {};
		items = items.filter(item => (seen[item.feature] = (seen[item.feature] || 0) + 1) <= options.limit);
	}
	if (!items.length) throw new Refusal('The gold directory holds no item for these features.');

	const client = FettleAi.createClient({ baseUrl, apiKey: key, model: options.model, fetchImpl: settings.fetch || globalThis.fetch });
	log(`Scoring ${items.length} gold item${items.length === 1 ? '' : 's'} under the ${options.style} style (${style.ref}) in the ${options.mode} mode. Each item offered in that mode is sent to ${FettleAi.hostOf(baseUrl)}.`);
	const rows = [];
	for (const item of items) {
		// One at a time: a development run should not trip a rate limit.
		// eslint-disable-next-line no-await-in-loop
		const row = await scoreItem(item, style, client, options.mode, organisation);
		rows.push(row);
		if (!row.offered) {
			log(`  ${row.id}  not offered in the ${options.mode} mode, so not sent`);
			continue;
		}
		log(row.answered
			? `  ${row.id}  ${row.abstained ? 'abstained' : `check ${row.verified ? 'passed' : 'failed'}  conformance ${show(row.conformance)}  house style ${show(row.houseStyleIssues)}  breaches ${show(row.styleBreaches)}  length ${show(row.lengthRatio)}  F1 ${show(row.unigramF1)}/${show(row.bigramF1)}  L ${show(row.rougeL)}`}`
			: `  ${row.id}  no answer (${row.error})`);
	}
	const features = aggregate(rows);
	const report = {
		format: REPORT_FORMAT,
		version: REPORT_VERSION,
		generatedAt: started.toISOString(),
		style: { choice: options.style, ref: style.ref, directives: style.directives },
		mode: options.mode,
		model: options.model,
		service: FettleAi.hostOf(baseUrl),
		promptVersions: Object.fromEntries(SCORED_FEATURES.map(feature => [feature, FettleAi.featureById(feature).promptVersion])),
		prompts: organisation
			? { organisation: organisation.id, revision: organisation.revision, overrides: (organisation.promptOverrides || []).map(override => `organisation:${override.id}@${override.version}`) }
			: { organisation: null, revision: null, overrides: [] },
		features,
		items: rows,
	};
	const destination = path.resolve(root, outPath);
	fs.mkdirSync(path.dirname(destination), { recursive: true });
	fs.writeFileSync(destination, `${JSON.stringify(report, null, '\t')}\n`, 'utf8');
	Object.keys(features).forEach(feature => {
		const f = features[feature];
		if (f.notOffered === f.items) {
			log(`${feature}: ${f.items} not offered in the ${options.mode} mode`);
			return;
		}
		log(`${feature}: ${f.answered} of ${f.items - f.notOffered} answered, ${f.abstained} abstained, ${f.passedOwnCheck} of ${f.written} passed the check${f.notOffered ? `, ${f.notOffered} not offered` : ''}`);
		log(`  conformance ${show(f.conformance)} (human wording ${show(f.humanConformance)})  house-style issues ${f.houseStyleIssues}  style breaches ${f.styleBreaches}  length ratio ${show(f.lengthRatio)}  word F1 ${show(f.unigramF1)}  word-pair F1 ${show(f.bigramF1)}  longest-sequence F1 ${show(f.rougeL)}`);
	});
	log(`Report written to ${path.relative(root, destination).split(path.sep).join('/')}`);
	return { report, path: destination };
}

if (require.main === module) {
	run(process.argv.slice(2)).then(() => { process.exitCode = 0; }, error => {
		const key = process.env[KEY_VARIABLE];
		let message = String((error && error.message) || error);
		if (key) message = message.split(key).join('[key]');
		console.error(message);
		process.exit(error instanceof Refusal ? error.exitCode : 1);
	});
}

module.exports = { run, parseArgs, checkedBaseUrl, insideLocal, loadGold, similarity, structuralChecks, styleCounts, outputText, conformance, requestFor, promptDocumentFor, Refusal, KEY_VARIABLE, SCORED_FEATURES };
