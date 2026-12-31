/* Smoke test for sampling and UK alignment:
   the WCAG-EM/GOV.UK sample-composition targets (accessibility
   information, contact, legal, settings pages), the configurable
   per-audit assistive-technology matrix — defaults, validation, cluster
   gating and the additive envelope field — and the question-wording law
   pass in the shared bank (2.5.7 single pointer, 3.3.7 autofill, 3.3.8
   paste-blocking/password managers).
   Run: node extension/tests/smoke_uk_alignment.js */
'use strict';

const fs = require('fs');
const path = require('path');
const ScannerSamplePlan = require(path.join(__dirname, '..', 'shared', 'sample-plan.js'));
const ScannerGuided = require(path.join(__dirname, '..', 'shared', 'guided.js'));
const ScannerExport = require(path.join(__dirname, '..', 'shared', 'export.js'));
const bank = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));
const prose = require(path.join(__dirname, '..', 'shared', 'report-prose.js'));
const ScannerReviewGuidance = require(path.join(__dirname, '..', 'shared', 'review-guidance.js'));
const ScannerWalkerGuidance = require(path.join(__dirname, '..', 'shared', 'walker-guidance.js'));
const ScannerDescriptions = require(path.join(__dirname, '..', 'shared', 'descriptions.js'));
const ScannerRecommendations = require(path.join(__dirname, '..', 'shared', 'recommendations.js'));
const ScannerContent = require(path.join(__dirname, '..', 'shared', 'copy.js'));
const ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));

let failures = 0;
function check(label, cond, detail) {
	if (cond) { console.log(`PASS: ${label}`); }
	else { console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`); failures++; }
}

// ---- WCAG-EM sample-composition targets ----

const NEW_TARGETS = ['accessibility', 'contact', 'legal', 'settings'];
check('the WCAG-EM page-kind targets exist in the targets table',
	NEW_TARGETS.every(id => ScannerSamplePlan.SAMPLE_TARGET_DEFS.some(t => t.id === id)));
check('the new targets are enabled by default',
	NEW_TARGETS.every(id => ScannerSamplePlan.defaultSampleTargets()[id] === true));

function reviewOne(candidate, targets) {
	return ScannerSamplePlan.reviewCandidates([candidate], { targets, existing: [] }).items[0];
}

check('an accessibility-statement page satisfies the accessibility target',
	reviewOne({ url: 'https://example.org/accessibility-statement', name: 'Accessibility statement' }, { accessibility: true })
		.targetIds.includes('accessibility'));
check('a contact page satisfies the contact target',
	reviewOne({ url: 'https://example.org/contact-us', name: 'Contact us' }, { contact: true })
		.targetIds.includes('contact'));
check('a privacy page satisfies the legal target',
	reviewOne({ url: 'https://example.org/privacy', name: 'Privacy notice' }, { legal: true })
		.targetIds.includes('legal'));
check('a preferences page satisfies the settings target',
	reviewOne({ url: 'https://example.org/preferences', name: 'Your preferences' }, { settings: true })
		.targetIds.includes('settings'));
check('a plain content page satisfies none of the new targets',
	(() => {
		const item = reviewOne({ url: 'https://example.org/news/story', name: 'A news story' },
			{ accessibility: true, contact: true, legal: true, settings: true });
		return NEW_TARGETS.every(id => !item.targetIds.includes(id));
	})());

// ---- The configurable AT matrix ----

check('the default matrix is the neutral single free screen reader',
	JSON.stringify(ScannerGuided.defaultGuided().atMatrix) === JSON.stringify(['NVDA']));
check('the offerable list carries the GDS-baseline tools',
	['NVDA', 'VoiceOver', 'TalkBack', 'ZoomText'].every(t => ScannerGuided.AT_TOOL_OPTIONS.includes(t)));
check('the licensed tools stay offerable, off the default',
	['JAWS', 'Dragon', 'Read&Write'].every(t => ScannerGuided.AT_TOOL_OPTIONS.includes(t)
		&& !ScannerGuided.defaultGuided().atMatrix.includes(t)));

const g = ScannerGuided.normaliseGuided({ atMatrix: ['JAWS', 'Betamax'] });
check('normalise drops unknown tool names', JSON.stringify(g.atMatrix) === JSON.stringify(['JAWS']));
check('an absent or emptied matrix falls back to the default',
	JSON.stringify(ScannerGuided.normaliseGuided({}).atMatrix) === JSON.stringify(['NVDA'])
	&& JSON.stringify(ScannerGuided.normaliseGuided({ atMatrix: ['Betamax'] }).atMatrix) === JSON.stringify(['NVDA']));
check('setAtMatrix refuses an empty matrix', ScannerGuided.setAtMatrix(ScannerGuided.defaultGuided(), []).ok === false);
{
	const guided = ScannerGuided.defaultGuided();
	const result = ScannerGuided.setAtMatrix(guided, ['JAWS', 'NVDA', 'Betamax']);
	check('setAtMatrix keeps known tools and drops unknown ones',
		result.ok && JSON.stringify(guided.atMatrix) === JSON.stringify(['JAWS', 'NVDA']));
}

// Cluster gating: the brand-specific clusters follow the matrix in both
// directions — off until the tool is added, on once it is; an explicit gate
// choice still wins. The screen-reader clusters are tool-neutral and stay.
function atStage() {
	return ScannerGuided.guidedStageList().find(s => s.id === 'at');
}
{
	// The tooltip cluster is element-tied, so give the session a page with
	// tooltips detected — the matrix rule sits in FRONT of the detection rule.
	const session = { pages: { p: { url: 'https://example.org/', elementTypes: ['tooltips'] } } };
	const guided = ScannerGuided.defaultGuided();
	const before = ScannerGuided.visibleClusters(atStage(), guided, session).map(c => c.id);
	check('the default matrix defaults the voice-control cluster off even with detections',
		!before.includes('dragon'));
	check('the default matrix keeps the tool-neutral screen-reader clusters on',
		before.includes('jaws-core') && before.includes('jaws-tooltips'));
	ScannerGuided.setAtMatrix(guided, ['NVDA', 'Dragon']);
	const after = ScannerGuided.visibleClusters(atStage(), guided, session).map(c => c.id);
	check('adding Dragon to the matrix switches its cluster on',
		after.includes('dragon') && after.includes('jaws-core'));
	ScannerGuided.setAtMatrix(guided, ['NVDA']);
	guided.scanElements.assistiveTech = ['dragon'];
	const explicit = ScannerGuided.visibleClusters(atStage(), guided, session).map(c => c.id);
	check('an explicit gate choice still beats the matrix default', explicit.includes('dragon'));
}

// A signed pack's list: the matrix starts from it instead of the default,
// the auditor's own ticks and unticks survive it arriving and leaving, and
// a tool leaving with the pack stays while the audit holds a result for it.
{
	const applyPack = (guided, tools) => (typeof ScannerGuided.applyPackAssistiveTechnologies === 'function'
		? ScannerGuided.applyPackAssistiveTechnologies(guided, tools)
		: { guided: ScannerGuided.normaliseGuided(guided), changed: false });
	const matrix = guided => JSON.stringify(ScannerGuided.normaliseGuided(guided).atMatrix);
	const PACK = ['Dragon', 'Narrator', 'Betamax'];

	const fresh = ScannerGuided.defaultGuided();
	const arrived = applyPack(fresh, PACK);
	check('a pack naming Dragon and Narrator replaces the default matrix with them, unknown names dropped',
		arrived.changed && matrix(fresh) === JSON.stringify(['Narrator', 'Dragon']), matrix(fresh));
	const session = { pages: { p: { url: 'https://example.org/', elementTypes: [] } } };
	check('the pack\'s Dragon switches the voice-control cluster on',
		ScannerGuided.visibleClusters(atStage(), fresh, session).some(c => c.id === 'dragon'));
	check('applying the same pack again changes nothing', applyPack(fresh, PACK).changed === false);
	check('removing the pack returns the matrix to the default',
		applyPack(fresh, []).changed && matrix(fresh) === JSON.stringify(['NVDA']), matrix(fresh));
	check('a pack naming no offered tool leaves the default',
		!applyPack(ScannerGuided.defaultGuided(), ['Betamax']).changed);

	const own = ScannerGuided.defaultGuided();
	ScannerGuided.setAtMatrix(own, ['NVDA', 'JAWS']);
	applyPack(own, PACK);
	check('a tool ticked by hand stays when a pack arrives',
		matrix(own) === JSON.stringify(['JAWS', 'Narrator', 'Dragon']), matrix(own));
	ScannerGuided.setAtMatrix(own, ['JAWS', 'Dragon']);
	check('a pack tool unticked by hand stays off when the pack is applied again',
		!applyPack(own, PACK).changed && matrix(own) === JSON.stringify(['JAWS', 'Dragon']), matrix(own));
	applyPack(own, []);
	check('removing the pack keeps the tool ticked by hand and returns the default',
		matrix(own) === JSON.stringify(['JAWS', 'NVDA']), matrix(own));

	const recorded = ScannerGuided.defaultGuided();
	applyPack(recorded, PACK);
	const dragonCheck = bank.scanConfigs.assistiveTech.clusters.find(c => c.id === 'dragon').ids[0];
	ScannerGuided.applyAnswer(recorded, dragonCheck, { answer: 'yes' });
	applyPack(recorded, []);
	check('a tool with a recorded result stays when the pack that named it is removed',
		matrix(recorded) === JSON.stringify(['NVDA', 'Dragon']), matrix(recorded));
	check('the recorded answer itself is kept', recorded.answers[dragonCheck] && recorded.answers[dragonCheck].answer === 'yes');
}

// Envelope: the matrix rides only with guided answers (additive field).
function sessionWithAnswer() {
	const session = { findings: [], pages: {}, samplePlan: [], browser: null, engineVersion: '', scannerVersion: '', guided: ScannerGuided.defaultGuided() };
	ScannerGuided.applyAnswer(session.guided, 'q-p1-links-new-tab', { answer: 'no' });
	return session;
}
{
	const withAnswers = ScannerExport.buildScannerExport(sessionWithAnswer());
	check('the envelope stamps assistiveTech alongside guided answers',
		withAnswers.version === 2 && JSON.stringify(withAnswers.assistiveTech) === JSON.stringify(['NVDA']));
	const plain = ScannerExport.buildScannerExport({ findings: [], pages: {}, samplePlan: [], browser: null, engineVersion: '', scannerVersion: '', guided: ScannerGuided.defaultGuided() });
	check('a plain scan export carries no assistiveTech field', plain.version === 1 && !('assistiveTech' in plain));
	const custom = sessionWithAnswer();
	ScannerGuided.setAtMatrix(custom.guided, ['NVDA', 'JAWS']);
	check('a customised matrix exports as chosen',
		JSON.stringify(ScannerExport.buildScannerExport(custom).assistiveTech) === JSON.stringify(['NVDA', 'JAWS']));
}

// ---- Question-wording law pass (bank) ----

function questionById(id) {
	for (const list of Object.values(bank.checklistConfig)) {
		for (const q of list) {
			if (q.id === id) return q;
			if (q.subQuestion && q.subQuestion.id === id) return q.subQuestion;
		}
	}
	return null;
}

check('2.5.7 wording asks for a single-pointer alternative and rules out keyboard-only',
	/single pointer/i.test(questionById('q-p2-drag').text)
	&& /keyboard operability is a separate criterion/i.test(questionById('q-p2-drag').tip)
	&& /does not stand in for it/i.test(questionById('q-p2-drag').tip));
check('3.3.7 wording rules out browser autofill as the site\'s answer',
	/cannot lean on browser autofill/i.test(questionById('q-p2-redundant-entry').tip));
check('3.3.8 wording covers paste-blocking and password managers',
	/paste left working/i.test(questionById('q-p2-auth').tip) && /password manager/i.test(questionById('q-p2-auth').tip));

// The screen-reader checks carry WCAG 1.3.1, 1.3.2, 2.4.4, 2.4.6, 2.5.3 and
// 4.1.2, so their coverage may not depend on which tool is in the matrix: no
// brand name and no tool-specific keystroke in the text or the tip.
const SCREEN_READER_CHECKS = [
	'q-p4-jaws-read-all', 'q-p4-jaws-logical-order', 'q-p4-jaws-recognise-elements',
	'q-p4-jaws-tooltips', 'q-p4-jaws-headings', 'q-p4-jaws-links',
];
const BRANDED = /JAWS|NVDA|VoiceOver|TalkBack|Dragon|Read&Write|ZoomText|Insert\+F\d/i;
check('the screen-reader checks name no tool and no tool-specific keystroke',
	SCREEN_READER_CHECKS.every(id => {
		const q = questionById(id);
		return q && !BRANDED.test(`${q.text} ${q.tip || ''} ${q.heading || ''}`);
	}));
check('the screen-reader checks say "the screen reader"',
	SCREEN_READER_CHECKS.every(id => /screen reader/i.test(questionById(id).text)));
check('the assistive-technology stage intro names no tool',
	!BRANDED.test(ScannerGuided.guidedStageList().find(s => s.id === 'at').intro));
check('the brand-specific checks keep their brand names',
	/Dragon/.test(questionById('q-p4-dragon-navigation').text));

// ---- Tool-neutral copy across the neutral product's own surfaces ----
// In the default interface, tool names appear in the matrix and in opt-in
// checks and their report wording. General copy uses terms such as
// "the screen reader", "voice control" or "reading support". These two
// passes prove it — the first over the copy the shared modules actually
// return, the second over the browser-only files' source with comments
// removed. Each surface carries an extraction guard so a pass can never
// succeed by reading nothing.

const BRAND_TOKENS = /\bJAWS\b|\bZoomText\b|\bRead\s*&\s*Write\b|\bTextHelp\b|\bDragon\b|\bSupernova\b|\bKurzweil\b|\bClaroRead\b/i;

// Stable question and cluster identifiers keep their historical names under
// the compatibility rule; they are keys, never copy, so they come out before
// the token test.
const COMPATIBILITY_IDENTIFIERS = /q-p4-jaws-[a-z-]+|q-p3-zoomtext-[a-z-]+|q-p4-texthelp-[a-z-]+|q-p4-dragon-[a-z-]+|jaws-core|jaws-tooltips/g;

function copyStrings(value, into) {
	const out = into || [];
	if (typeof value === 'string') out.push(value);
	else if (Array.isArray(value)) value.forEach(item => copyStrings(item, out));
	else if (value && typeof value === 'object') Object.values(value).forEach(item => copyStrings(item, out));
	return out;
}

function branded(strings) {
	return strings.filter(s => BRAND_TOKENS.test(String(s).replace(COMPATIBILITY_IDENTIFIERS, '')));
}

// The brand-specific opt-in cluster: its checks, its label and its report
// wording are the tool's own, and are exempt by name rather than by accident.
const dragonCluster = bank.assistiveTechClusters.find(c => c.id === 'dragon');
const DRAGON_CHECK_IDS = dragonCluster ? dragonCluster.ids.slice() : [];

const stages = ScannerGuided.guidedStageList();

const NEUTRAL_COPY_SURFACES = [
	{
		name: 'review guidance (how to check each manual item)',
		strings: () => copyStrings(ScannerReviewGuidance.REVIEW_GUIDANCE)
			.concat([ScannerReviewGuidance.CHECK_LABEL]),
		sentinel: ScannerReviewGuidance.REVIEW_GUIDANCE['td-has-header'].check,
	},
	{
		name: 'walker guidance and note hints',
		strings: () => copyStrings(ScannerWalkerGuidance.WALKER_GUIDANCE)
			.concat(copyStrings(ScannerWalkerGuidance.NOTE_HINTS)),
		sentinel: ScannerWalkerGuidance.WALKER_GUIDANCE['q-p4-jaws-read-all'].tables,
	},
	{
		name: 'curated finding descriptions',
		strings: () => copyStrings(ScannerDescriptions.DESCRIPTIONS),
		sentinel: ScannerDescriptions.DESCRIPTIONS['image-alt'],
	},
	{
		name: 'curated recommendations',
		strings: () => copyStrings(ScannerRecommendations.RECOMMENDATIONS),
		sentinel: ScannerRecommendations.RECOMMENDATIONS['image-alt'].action,
	},
	{
		name: 'the validated content catalogue',
		strings: () => copyStrings(ScannerContent.CATALOGUE),
		sentinel: ScannerContent.text('screenshot.captured'),
	},
	{
		name: 'manual test helpers',
		strings: () => copyStrings(ScannerHelpers.HELPERS),
		sentinel: ScannerHelpers.HELPERS.tabStops.title,
	},
	{
		name: 'guided stage briefs and reviews',
		strings: () => stages.flatMap(stage => copyStrings(ScannerGuided.stageStream(stage.id) || {})),
		sentinel: ScannerGuided.stageStream('at').brief.instruction,
	},
	{
		name: 'guided stage labels and intros',
		// The brand-specific cluster's own label is exempt; every other
		// cluster label is neutral copy.
		strings: () => stages.flatMap(stage => [stage.label, stage.intro, stage.gateLabel || '']
			.concat((stage.clusters || []).filter(c => c.id !== 'dragon').map(c => c.label))),
		sentinel: stages.find(stage => stage.id === 'page-scan').intro,
	},
	{
		name: 'scan-stage headings, help and recommended-pages copy',
		strings: () => Object.values(bank.scanConfigs).flatMap(cfg => [
			cfg.heading || '', cfg.help || '', cfg.gateLabel || '', cfg.kicker || '',
			cfg.recommendationHeading || '', cfg.recommendationEmpty || '',
		]),
		sentinel: bank.scanConfigs.keyboard.recommendationHeading,
	},
	{
		name: 'checklist question wording outside the brand-specific cluster',
		strings: () => Object.values(bank.checklistConfig).flat()
			.flatMap(q => [q, q.subQuestion].filter(Boolean))
			.filter(q => !DRAGON_CHECK_IDS.includes(q.id))
			.flatMap(q => [q.text || '', q.tip || '', q.heading || '']),
		sentinel: questionById('q-p4-jaws-read-all').text,
	},
	{
		name: 'curated report prose outside the brand-specific cluster',
		strings: () => prose.classifiedQuestionIds
			.filter(id => !DRAGON_CHECK_IDS.includes(id))
			.map(id => prose.passText(id)),
		sentinel: prose.passText('q-p4-jaws-read-all'),
	},
];

NEUTRAL_COPY_SURFACES.forEach(surface => {
	const strings = surface.strings().filter(s => typeof s === 'string' && s.trim());
	// Extraction guard: the assertion below is only meaningful if this really
	// read the surface's own copy.
	check(`${surface.name}: the sweep read the surface's own copy`,
		strings.length > 0 && strings.includes(surface.sentinel));
	const hits = branded(strings);
	check(`${surface.name}: names no assistive-technology product`,
		hits.length === 0, hits.slice(0, 3).join(' | '));
});

check('the brand-specific cluster keeps its own wording and its own label',
	DRAGON_CHECK_IDS.length === 3
	&& DRAGON_CHECK_IDS.every(id => /Dragon/.test(prose.passText(id)))
	&& /Dragon/.test(dragonCluster.label));
check('the offerable-tool list still names the tools it offers',
	['JAWS', 'ZoomText', 'Read&Write'].every(t => ScannerGuided.AT_TOOL_OPTIONS.includes(t)));

// ---- The browser-only files ----
// script.js, the panel, the on-page card, the content helpers and the worker
// cannot be required from Node, so they are read as source with comments
// removed: comments are engineering notes, not copy, and the vision's own
// "Dragon rule" is named in several of them. Each file proves the strip both
// kept its code and removed its comments before the token test runs.

function stripComments(source) {
	const REGEX_MAY_FOLLOW = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^', '<', '>']);
	let out = '';
	let previous = '';
	let i = 0;
	while (i < source.length) {
		const ch = source[i];
		if (ch === '/' && source[i + 1] === '/') {
			while (i < source.length && source[i] !== '\n') i++;
			continue;
		}
		if (ch === '/' && source[i + 1] === '*') {
			i += 2;
			while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
			i += 2;
			continue;
		}
		if (ch === '"' || ch === '\'' || ch === '`') {
			out += ch;
			i++;
			while (i < source.length) {
				const c = source[i];
				if (c === '\\') { out += c + (source[i + 1] || ''); i += 2; continue; }
				out += c;
				i++;
				if (c === ch) break;
				if (c === '\n' && ch !== '`') break;
			}
			previous = ch;
			continue;
		}
		if (ch === '/' && REGEX_MAY_FOLLOW.has(previous)) {
			out += ch;
			i++;
			let inClass = false;
			while (i < source.length) {
				const c = source[i];
				if (c === '\\') { out += c + (source[i + 1] || ''); i += 2; continue; }
				out += c;
				i++;
				if (c === '[') inClass = true;
				else if (c === ']') inClass = false;
				else if (c === '/' && !inClass) break;
				else if (c === '\n') break;
			}
			previous = '/';
			continue;
		}
		out += ch;
		if (!/\s/.test(ch)) previous = ch;
		i++;
	}
	return out;
}

const REPO_ROOT = path.join(__dirname, '..', '..');
const BROWSER_ONLY_SURFACES = [
	{
		file: path.join('app', 'script.js'),
		keep: 'const required = pageScopeIsRequired();',
		drop: 'pass as a form and "Dragon" as a drag',
	},
	{
		file: path.join('extension', 'sidepanel', 'sidepanel.js'),
		keep: 'data-guided-change-answer=',
		drop: 'Panel-local: the last collected census',
	},
	{
		file: path.join('extension', 'content', 'card.js'),
		keep: 'changeBtn.textContent',
		drop: 'Dragon rule',
	},
	{
		file: path.join('extension', 'content', 'helpers.js'),
		keep: 'ANNOUNCE_CONTROL_CAP',
		drop: 'Dragon commands ought to work',
	},
	{
		file: path.join('extension', 'background', 'service-worker.js'),
		keep: "codedError('scan-no-results'",
		drop: 'global ScannerWcag',
	},
	{
		file: path.join('extension', 'sidepanel', 'sidepanel.html'),
		html: true,
		keep: 'Auditpad Scanner',
		drop: 'only present while a recording runs',
	},
];

BROWSER_ONLY_SURFACES.forEach(surface => {
	const source = fs.readFileSync(path.join(REPO_ROOT, surface.file), 'utf8');
	const stripped = surface.html
		? source.replace(/<!--[\s\S]*?-->/g, '')
		: stripComments(source);
	// Extraction guards: the strip kept the file's own content, and it really
	// did remove the comments the token test must not read.
	check(`${surface.file}: the strip kept the file's content`, stripped.includes(surface.keep));
	check(`${surface.file}: the strip removed the file's comments`,
		source.includes(surface.drop) && !stripped.includes(surface.drop));
	const remaining = stripped.replace(COMPATIBILITY_IDENTIFIERS, '');
	const match = remaining.match(BRAND_TOKENS);
	check(`${surface.file}: names no assistive-technology product outside its comments`,
		!match, match ? `${match[0]} near: ${remaining.slice(Math.max(0, match.index - 60), match.index + 60).replace(/\s+/g, ' ')}` : '');
});

// ---- The Scanner termbase ----
// One term per concept everywhere: the destructive action that empties the
// audit session is "Clear all results" on its control, its confirmation and
// in every sentence that names it. Variants are the leak this catches —
// "clear everything" on a confirm button, a bare "Clear all" in prose — so
// the same act is never named two ways. Comments are stripped first: the
// lint reads what the auditor reads.
const SCANNER_TERMBASE = [
	{
		term: 'Clear all results',
		forbidden: [/\bclear everything\b/i, /\bClear all\b(?! results)/],
		surfaces: [
			path.join('extension', 'sidepanel', 'sidepanel.html'),
			path.join('extension', 'sidepanel', 'sidepanel.js'),
			path.join('extension', 'content', 'card.js'),
			path.join('extension', 'background', 'service-worker.js'),
			path.join('extension', 'shared', 'copy.js'),
			path.join('extension', 'README.md'),
		],
	},
	// A finding and an observation are records the auditor added, so taking
	// one away is Delete, the verb the Workbench uses for the same act.
	{
		term: 'Delete finding',
		forbidden: [/\bRemove (?:the|this) finding\b/, /\bFinding removed\b/],
		surfaces: [
			path.join('extension', 'sidepanel', 'sidepanel.js'),
			path.join('extension', 'shared', 'copy.js'),
			path.join('extension', 'README.md'),
		],
	},
	{
		term: 'Delete observation',
		forbidden: [/\bDiscard (?:the|this) observation\b/, /\bObservation discarded\b/],
		surfaces: [
			path.join('extension', 'sidepanel', 'sidepanel.js'),
			path.join('extension', 'shared', 'copy.js'),
			path.join('extension', 'README.md'),
		],
	},
];
SCANNER_TERMBASE.forEach(entry => {
	let approvedSeen = 0;
	entry.surfaces.forEach(file => {
		const source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
		const stripped = /\.html$/.test(file) ? source.replace(/<!--[\s\S]*?-->/g, '')
			: /\.md$/.test(file) ? source
				: stripComments(source);
		// Wrapped prose carries the term across a line break.
		const text = stripped.replace(/\s+/g, ' ');
		if (text.includes(entry.term)) approvedSeen += 1;
		entry.forbidden.forEach(pattern => {
			const match = text.match(pattern);
			check(`${file}: names "${entry.term}" in its approved form only`,
				!match, match ? `${match[0]} near: ${text.slice(Math.max(0, match.index - 60), match.index + 60)}` : '');
		});
	});
	// The control and its confirmation live in the panel markup and the
	// README names them; a term nobody uses is a stale termbase entry.
	check(`"${entry.term}" is live on the surfaces the termbase covers`, approvedSeen >= 2, `${approvedSeen} surface(s)`);
});

// ---- Plain English in the mirrored question bank ----

// British plain English carries no Latin abbreviations. The mirrored bank is
// read here so the Scanner's own copy of every question and tip is checked on
// this side of the mirror as well as on the Workbench's.
{
	const bankSource = fs.readFileSync(path.join(__dirname, '..', 'shared', 'question-bank.js'), 'utf8');
	const LATIN = /\b(?:e\.g\.|i\.e\.|etc\.|viz\.|cf\.)/i;
	const offenders = [];
	for (const match of bankSource.matchAll(/(?:^|\s)(text|tip):\s*(['"])((?:\\.|(?!\2).)*)\2/gm)) {
		if (LATIN.test(match[3])) offenders.push(`${match[1]}: ${match[3].slice(0, 70)}`);
	}
	check('the question bank asks and hints in plain English, with no Latin abbreviations',
		offenders.length === 0, offenders.join(' | '));
}

console.log(failures ? `\n${failures} UK-alignment smoke check(s) FAILED` : '\nAll UK-alignment smoke checks passed');
process.exit(failures ? 1 : 0);
