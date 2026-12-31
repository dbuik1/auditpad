/* Focused smoke for the language-of-parts second opinion
   (AI catalogue F20, WCAG 3.1.2).

   The criterion IS the exception list. A British English page is full of
   borrowed words — cafe, cliche, per cent — and a model asked about every
   paragraph flags them on nearly every page. So the narrowing happens three
   times: the cheap function-word pre-filter, then the vendored franc reading
   what survives it — both on this machine, before anything travels — and
   again in the prompt, which names the loan-word rule outright.

   franc is the corroborating judge. A verdict
   renders only where franc and the model agree the passage is not English,
   and it names a language only where they agree on the name.

   Driven end to end against tests/js/helpers/openai-mock.js, with jsdom for
   the page half. What is pinned:
     - a passage whose only foreign-looking word is "cafe" never travels;
     - a passage that already declares its own language never travels;
     - a page whose foreign passages all declare themselves asks nothing;
     - a passage franc reads as English never travels, and a verdict about
       one renders nothing;
     - a run too short for franc to settle still travels, and renders
       without a language name;
     - the golden context: the declared language and the narrowed passages;
     - an `other-language` verdict the two agree on becomes one advisory
       review item quoting the passage verbatim and naming the language;
     - a verdict naming a language franc did not renders unnamed;
     - `english` and `uncertain` render nothing;
     - a feature that is off refuses before anything leaves the machine;
     - the review item is advisory in an export and can only be a pointer;
     - AT-safe mode refuses the page read this feature needs;
     - the vendored identifier loads in the worker and never in a page.

   Run: node extension/tests/smoke_ai_language_of_parts.js   (requires jsdom at the repo root) */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { JSDOM } = require('jsdom');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const { functionSource } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'source-text.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerAiPageContext = require(path.join(ROOT, 'shared', 'ai-page-context.js'));
const ScannerNormalise = require(path.join(ROOT, 'shared', 'normalise.js'));
const ScannerReviewGuidance = require(path.join(ROOT, 'shared', 'review-guidance.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));
const { orderedIn } = require('../../tests/js/helpers/ordering.js');

const FEATURE = ScannerAiScanner.FEATURES.LANGUAGE_OF_PARTS;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the page -----------------------------------------------------------
// Deliberately British English throughout, apart from one genuine French
// passage. "cafe" is written without an accent, which is ordinary British
// English usage and the exact thing a model over-flags.
const FRENCH = 'Nous vous remercions de votre visite dans notre magasin et nous esperons vous revoir tres bientot.';
// English prose that quotes one Greek word. The cheap pre-filter sees a
// Greek letter and calls it a candidate; franc reads the passage and says
// English. This is the corroboration franc is here for.
const QUOTING_GREEK = 'The word λόγος appears in the text and it means word or reason in the original language.';
// Long enough to be collected, but almost all of it is reference numbers, so
// franc is left with seven letters to read — under its own reliable floor.
const TOO_SHORT_FOR_FRANC = 'Дякуємо! 2024/2025 (12/34), 55.66.77, 88/99, 100, 2468.';
const PAGE = `<!doctype html><html lang="en-GB"><body>
	<main>
		<p>The cafe on the ground floor opens at eight every weekday and serves hot food until three.</p>
		<p>Around forty per cent of visitors said the timetable was a cliche of the old one, which we have now changed.</p>
		<p>${FRENCH}</p>
		<p lang="cy">Mae'r llyfrgell ar agor bob dydd o'r wythnos ac mae croeso i bawb ddod i mewn i ddarllen.</p>
		<p>${QUOTING_GREEK}</p>
		<p>Short.</p>
	</main>
</body></html>`;

// A page that does the right thing: every foreign passage declares itself.
const DECLARED_PAGE = `<!doctype html><html lang="en-GB"><body>
	<main>
		<p>The cafe on the ground floor opens at eight every weekday and serves hot food until three.</p>
		<p lang="fr">${FRENCH}</p>
		<p lang="cy">Mae'r llyfrgell ar agor bob dydd o'r wythnos ac mae croeso i bawb ddod i mewn i ddarllen.</p>
	</main>
</body></html>`;

const dom = new JSDOM(PAGE, { url: 'https://example.test/about' });
const collected = ScannerAiPageContext.collectLanguageRuns(dom.window.document);

check('the page’s declared language is read from the document element',
	collected.declaredLanguage === 'en-GB');
check('a passage that already declares its own language is not collected',
	!collected.runs.some(run => /llyfrgell/.test(run.text)));
check('a passage under fifty characters is not collected',
	!collected.runs.some(run => run.text === 'Short.'));
check('the ordinary British English passages are collected before narrowing',
	collected.runs.length === 4, collected.runs.map(run => run.text.slice(0, 30)).join(' | '));

const narrowed = ScannerAiPageContext.narrowLanguageRuns(collected.runs);
check('only the genuinely foreign passage survives the narrowing',
	narrowed.length === 1 && /esperons/.test(narrowed[0].text),
	narrowed.map(run => run.text.slice(0, 40)).join(' | '));
check('a passage whose only foreign-looking word is "cafe" is English',
	ScannerAiPageContext.classifyRun('The cafe on the ground floor opens at eight every weekday and serves hot food.') === 'english');
check('"per cent" and "cliche" are English too',
	ScannerAiPageContext.classifyRun('Around forty per cent of visitors called it a cliche, so we have changed it.') === 'english');
check('the loan-word list is the criterion, and it names cafe',
	ScannerAiPageContext.LOAN_WORDS.indexOf('cafe') !== -1);
check('the pre-filter names the language it suspects, not just a verdict',
	ScannerAiPageContext.identifyRun(FRENCH).language === 'fr',
	JSON.stringify(ScannerAiPageContext.identifyRun(FRENCH)));
check('a Cyrillic passage is identified by its script',
	ScannerAiPageContext.identifyRun('Мы благодарим вас за визит и надеемся увидеть вас снова в ближайшее время.').language === 'cyrillic');
check('each narrowed run carries a stable identifier and both readings',
	narrowed[0].id === `run-${narrowed[0].sourceIndex}`
	&& narrowed[0].suspectedLanguage === 'fr' && narrowed[0].francLanguage === 'fr',
	JSON.stringify(narrowed[0]));

// ---- franc, the corroborating judge -------------------------------------
check('the vendored identifier is a real one, pinned and licensed beside itself',
	fs.existsSync(path.join(ROOT, 'vendor', 'franc.js'))
	&& fs.existsSync(path.join(ROOT, 'vendor', 'FRANC-LICENSE.txt'))
	&& /franc-all 7\.2\.0/.test(fs.readFileSync(path.join(ROOT, 'vendor', 'FRANC-LICENSE.txt'), 'utf8')));
/* Welsh is the reason the complete franc build is the vendored one: the
   smaller builds carry no Welsh, Irish or Scottish Gaelic at all, which are
   the languages a British public-sector page most often carries a passage
   of. */
check('franc reads the languages a British public-sector page carries',
	ScannerAiPageContext.francReading(FRENCH) === 'fr'
	&& ScannerAiPageContext.francReading("Mae'r llyfrgell ar agor bob dydd o'r wythnos ac mae croeso i bawb ddod i mewn i ddarllen.") === 'cy'
	&& ScannerAiPageContext.francReading('Σας ευχαριστούμε για την επίσκεψή σας στο κατάστημά μας και ελπίζουμε να σας δούμε ξανά σύντομα.') === 'el',
	[FRENCH, 'welsh', 'greek'].join(' | ').slice(0, 60));
check('a model name and a franc code meet in one per-language vocabulary',
	ScannerAiPageContext.languageCode('Welsh (Cymraeg)') === 'cy'
	&& ScannerAiPageContext.languageCode('Scottish Gaelic') === 'gd'
	// Whole words only, or "Malayalam" would answer to "Malay".
	&& ScannerAiPageContext.languageCode('Malayalam') === 'ml'
	&& ScannerAiPageContext.languageCode('Klingon') === '');
check('franc reads English prose that quotes a foreign word as English',
	ScannerAiPageContext.francReading(QUOTING_GREEK) === 'en');
check('the pre-filter alone would have sent that passage',
	ScannerAiPageContext.identifyRun(QUOTING_GREEK).verdict === 'candidate');
check('so a passage franc reads as English never travels',
	!narrowed.some(run => /λόγος/.test(run.text)),
	narrowed.map(run => run.text.slice(0, 30)).join(' | '));
check('franc is undecided on a run with too little for it to read',
	ScannerAiPageContext.francReading(TOO_SHORT_FOR_FRANC) === 'und'
	&& ScannerAiPageContext.francScorableLength(TOO_SHORT_FOR_FRANC) < ScannerAiPageContext.FRANC_MIN_RELIABLE_CHARS,
	String(ScannerAiPageContext.francScorableLength(TOO_SHORT_FOR_FRANC)));
check('an undecided run still goes for a second opinion',
	ScannerAiPageContext.narrowLanguageRuns([{ index: 0, text: TOO_SHORT_FOR_FRANC }]).length === 1);
check('franc is asked only about the languages this module can compare',
	ScannerAiPageContext.FRANC_ONLY.length === Object.keys(ScannerAiPageContext.FRANC_CODES).length
	&& ScannerAiPageContext.FRANC_CODES.cym === 'cy' && ScannerAiPageContext.FRANC_CODES.eng === 'en');

check('the two readings agreeing on a name renders that name',
	ScannerAiPageContext.languageVerdict('fr', 'French').renders === true
	&& ScannerAiPageContext.languageVerdict('fr', 'French').named === 'French');
check('the two readings disagreeing on the name still renders, unnamed',
	ScannerAiPageContext.languageVerdict('fr', 'German').renders === true
	&& ScannerAiPageContext.languageVerdict('fr', 'German').named === '');
check('franc reading English renders nothing, whatever the model said',
	ScannerAiPageContext.languageVerdict('en', 'Greek').renders === false
	&& ScannerAiPageContext.languagesAgree('en', 'Greek') === false);
check('an undecided franc renders the passage without a name',
	ScannerAiPageContext.languageVerdict('und', 'Basque').renders === true
	&& ScannerAiPageContext.languageVerdict('und', 'Basque').named === '');
/* Two close neighbours are the reason the vocabulary is per language and not
   per script: franc reads this Russian sentence as Macedonian, so the item
   hands over the passage rather than confidently naming Russian. */
check('two readings from the same script still have to settle on one language',
	ScannerAiPageContext.francReading('Мы благодарим вас за визит и надеемся увидеть вас снова в ближайшее время.') === 'mk'
	&& ScannerAiPageContext.languageVerdict('mk', 'Russian').renders === true
	&& ScannerAiPageContext.languageVerdict('mk', 'Russian').named === ''
	&& ScannerAiPageContext.languageVerdict('ru', 'Russian').named === 'Russian');
check('no franc at all renders nothing — the corroboration is not optional',
	ScannerAiPageContext.languageVerdict('', 'French').renders === false);

function configFor(overrides) {
	return FettleAi.resolveConfig(Object.assign({
		preferences: {
			enabled: true,
			coach: true,
			baseUrl: 'http://127.0.0.1:1/v1',
			model: 'test-model',
			features: { [FEATURE]: true },
		},
		sessionConfig: { apiKey: 'test-key', keyOrigin: 'http://127.0.0.1:1', source: 'settings' },
	}, overrides || {}));
}

function clientFor(mock, config) {
	return FettleAi.createClient({
		baseUrl: mock.url,
		apiKey: 'test-key',
		model: 'test-model',
		contextOptions: config.contextOptions,
		fetchImpl: (url, init) => fetch(url, init),
		maxRetries: 0,
	});
}

function answer(runs) {
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ runs }) }, finish_reason: 'stop' }] } };
}

function normaliseRule(rule) {
	return ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: [rule] }, {
		pageUrl: 'https://example.test/about',
		pageTitle: 'About',
		browser: { name: 'Google Chrome', version: '138' },
		descriptions: {},
		recommendations: {},
		reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
		reviewRuleIds: [],
		capturedAt: '2026-08-20T09:00:00.000Z',
	}).needsReview;
}

(async function run() {
	console.log('AI language-of-parts second opinion (F20)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, config), config,
			declaredLanguage: collected.declaredLanguage, runs: collected.runs,
		});

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildLanguageContext(collected.declaredLanguage, narrowed, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('the page’s declared language travels', built.context.declaredLanguage === 'en-GB');
		check('only the narrowed passages travel', built.context.textRuns.length === 1);

		const serialised = JSON.stringify(body);
		check('the cafe passage never leaves the machine', !/ground floor opens at eight/.test(serialised));
		check('the per cent passage never leaves the machine', !/forty per cent/.test(serialised));
		check('the passage already carrying its own lang never leaves the machine', !/llyfrgell/.test(serialised));
		check('the passage franc read as English never leaves the machine', !/λόγος/.test(serialised));
		check('no page address travels', !/example\.test/.test(serialised));
		const prompt = String(body.messages[1].content);
		const system = String(body.messages[0].content);
		// The task travels in the system message after the shared preamble, and the
		// user message carries fenced data alone, so a quote lifted from the
		// instructions can never pass the grounding check.
		check('the system message opens with the shared preamble and carries this feature\'s task',
			body.messages[0].role === 'system' && system.startsWith(FettleAi.PROMPT_PREAMBLE)
			&& system.includes(ScannerAiScanner.PROMPTS[FEATURE]));
		check('the user message carries data and no instructions',
			prompt.startsWith('<<<AUDITPAD-DATA') && !prompt.includes(ScannerAiScanner.PROMPTS[FEATURE].slice(0, 40)));
		check('the reply shape is spelled out from the schema',
			Object.keys(ScannerAiScanner.SCHEMAS[FEATURE].properties).every(key => system.includes(`"${key}"`)));
		check('the request carries this feature\'s own length limit and temperature',
			body.max_tokens === ScannerAiScanner.BUDGETS[FEATURE].maxTokens && body.temperature === ScannerAiScanner.BUDGETS[FEATURE].temperature,
			`${body.max_tokens} / ${body.temperature}`);
		check('the passages are fenced as data', /<<<AUDITPAD-DATA/.test(prompt));
		check('the prompt names the loan-word rule, cafe included',
			/cafe, cliche, rendezvous, per cent/.test(system));
		await mock.close();
	}

	// ---- 2. An other-language verdict becomes one advisory item ----------
	{
		const mock = await startMockAi({
			completions: answer([{
				run_index: 0, run_id: narrowed[0].id,
				verdict: 'other-language',
				language: 'French',
				because: 'The whole passage is written in French.',
				evidence_quote: FRENCH,
			}]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, config), config,
			declaredLanguage: collected.declaredLanguage, runs: collected.runs,
		});
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('one advisory review item carries the passage', !!result.rule && result.rule.nodes.length === 1);
		check('the passage is quoted verbatim in the review item',
			result.rule.nodes[0].failureSummary.indexOf(FRENCH) !== -1,
			result.rule.nodes[0].failureSummary);
		check('the suggested language is named', /French/.test(result.rule.nodes[0].failureSummary));
		check('the rule carries no WCAG tag, which is what makes it advisory',
			result.rule.tags.length === 0);
		check('the rule is the one shared/review-guidance.js maps',
			result.rule.id === ScannerAiScanner.RULE_IDS.LANGUAGE_OF_PARTS
			&& !!ScannerReviewGuidance.REVIEW_GUIDANCE[result.rule.id]);
		await mock.close();
	}

	// ---- 3. A quote the page never carried is dropped whole --------------
	{
		const mock = await startMockAi({
			completions: answer([{
				run_index: 0, run_id: narrowed[0].id,
				verdict: 'other-language',
				language: 'German',
				because: 'Invented.',
				evidence_quote: 'Ein Satz der nie auf der Seite stand.',
			}]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, config), config,
			declaredLanguage: collected.declaredLanguage, runs: collected.runs,
		});
		check('an answer quoting text the page never carried produces nothing',
			result.ok === true && result.rule === null);
		await mock.close();
	}

	// ---- 3b. The two naming different languages renders, unnamed ---------
	{
		const mock = await startMockAi({
			completions: answer([{
				run_index: 0, run_id: narrowed[0].id,
				verdict: 'other-language',
				language: 'German',
				because: 'The whole passage is written in German.',
				evidence_quote: FRENCH,
			}]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, config), config,
			declaredLanguage: collected.declaredLanguage, runs: collected.runs,
		});
		const summary = result.rule && result.rule.nodes[0] && result.rule.nodes[0].failureSummary;
		check('franc reading French and the model naming German still hands over the passage',
			result.ok === true && !!result.rule && result.rule.nodes.length === 1,
			JSON.stringify(result && result.rule));
		check('the passage is still quoted verbatim', String(summary).indexOf(FRENCH) !== -1, summary);
		check('no language is named when the two readings do not settle on one',
			!/German/.test(String(summary)) && !/French/.test(String(summary)), summary);
		check('the model’s reason for the name it chose goes with the name',
			!/written in German/.test(String(summary)), summary);
		await mock.close();
	}

	// ---- 3d. A run franc could not settle renders without a name ---------
	{
		const shortRuns = [{ index: 0, text: TOO_SHORT_FOR_FRANC }];
		const shortNarrowed = ScannerAiPageContext.narrowLanguageRuns(shortRuns);
		const mock = await startMockAi({
			completions: answer([{
				run_index: 0, run_id: shortNarrowed[0].id,
				verdict: 'other-language',
				language: 'Ukrainian',
				because: 'The words are Ukrainian.',
				evidence_quote: TOO_SHORT_FOR_FRANC,
			}]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, config), config,
			declaredLanguage: 'en-GB', runs: shortRuns,
		});
		const summary = result.rule && result.rule.nodes[0] && result.rule.nodes[0].failureSummary;
		check('a run too short for franc still reaches the model',
			mock.requests.length === 1 && JSON.stringify(mock.requests[0].body).includes('2468'));
		check('and the verdict renders as a passage in another language, unnamed',
			!!result.rule && result.rule.nodes.length === 1
			&& !/Ukrainian/.test(String(summary)),
			summary);
		await mock.close();
	}

	// ---- 3c. A verdict carrying another passage's identifier is dropped --
	{
		const mock = await startMockAi({
			completions: answer([{
				run_index: 0, run_id: 'run-999',
				verdict: 'other-language',
				language: 'French',
				because: 'The whole passage is written in French.',
				evidence_quote: FRENCH,
			}]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, config), config,
			declaredLanguage: collected.declaredLanguage, runs: collected.runs,
		});
		check('a verdict about a run identifier that was never sent produces nothing',
			result.ok === true && result.rule === null);
		await mock.close();
	}

	// ---- 4. English and uncertain render nothing -------------------------
	{
		const mock = await startMockAi({
			completions: answer([
				{ run_index: 0, run_id: narrowed[0].id, verdict: 'uncertain', language: '', because: 'The passage is too short to settle.', evidence_quote: FRENCH },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const uncertain = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, config), config,
			declaredLanguage: collected.declaredLanguage, runs: collected.runs,
		});
		check('an uncertain verdict produces nothing to review',
			uncertain.ok === true && uncertain.rule === null);
		await mock.close();

		const mockEnglish = await startMockAi({
			completions: answer([
				{ run_index: 0, run_id: narrowed[0].id, verdict: 'english', language: 'English', because: 'Borrowed words in English prose.', evidence_quote: FRENCH },
			]),
		});
		const englishConfig = Object.assign(configFor(), { baseUrl: mockEnglish.url });
		const english = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mockEnglish, englishConfig), config: englishConfig,
			declaredLanguage: collected.declaredLanguage, runs: collected.runs,
		});
		check('an english verdict produces nothing to review',
			english.ok === true && english.rule === null);
		await mockEnglish.close();
	}

	// ---- 5. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refused = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, off), config: off,
			declaredLanguage: 'en-GB', runs: collected.runs,
		});
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const allEnglish = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, config), config,
			declaredLanguage: 'en-GB',
			runs: collected.runs.filter(item => !/esperons/.test(item.text)),
		});
		check('a page the narrowing clears entirely asks nothing',
			allEnglish.ok === false && allEnglish.reason === 'no-evidence');

		// The page that already does the right thing: nothing to report, and
		// nothing sent to find that out.
		const declaredDom = new JSDOM(DECLARED_PAGE, { url: 'https://example.test/bilingual' });
		const declaredRuns = ScannerAiPageContext.collectLanguageRuns(declaredDom.window.document);
		const marked = await ScannerAiScanner.reviewLanguageOfParts({
			client: clientFor(mock, config), config,
			declaredLanguage: declaredRuns.declaredLanguage, runs: declaredRuns.runs,
		});
		check('a page whose foreign passages all declare their own language asks nothing',
			marked.ok === false && marked.reason === 'no-evidence',
			JSON.stringify({ runs: declaredRuns.runs.length, marked: marked.reason }));
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 6. Advisory all the way into the export -------------------------
	{
		const rule = {
			id: ScannerAiScanner.RULE_IDS.LANGUAGE_OF_PARTS,
			tags: [],
			help: ScannerAiScanner.LANGUAGE_HELP,
			helpUrl: '',
			impact: null,
			nodes: [{ target: ['main > p:nth-of-type(3)'], html: `<p>${FRENCH}</p>`, failureSummary: `AI second opinion – read as French: “${FRENCH}”.` }],
		};
		const finding = normaliseRule(rule)[0];
		check('it is advisory because it maps to no WCAG criterion',
			finding.advisory === true && finding.wcagCriteria.length === 0);
		check('it carries the review guidance and the mapped checklist question',
			finding.checkGuidance === ScannerReviewGuidance.REVIEW_GUIDANCE[rule.id].check
			&& finding.workbenchQuestions.indexOf('q-p5-language-parts') !== -1);

		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://example.test/about': { url: 'https://example.test/about', title: 'About', scannedAt: '2026-08-20T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
			findings: [finding],
			guided: null,
		};
		const built = ScannerExport.buildScannerExport(session, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('an unresolved advisory item exports no finding', built.findings.length === 0);
		check('it exports as a manual-check pointer to the language-of-parts check',
			built.manualChecks.length === 1
			&& built.manualChecks[0].questions.indexOf('q-p5-language-parts') !== -1);
		check('the export validates', ScannerExport.validateScannerExport(built).length === 0,
			ScannerExport.validateScannerExport(built).join(' | '));

		const confirmed = JSON.parse(JSON.stringify(session));
		confirmed.findings[0].resolution = { outcome: 'finding', at: '2026-08-20T09:30:00.000Z' };
		const confirmedExport = ScannerExport.buildScannerExport(confirmed, { exportedAt: '2026-08-20T10:00:00.000Z' });
		check('confirming it still exports no finding', confirmedExport.findings.length === 0);
		check('confirming it keeps the pointer', confirmedExport.manualChecks.length === 1);
	}

	// ---- 7. The page read goes through the AT-safe choke point -----------
	{
		const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const collector = functionSource('aiPageContextFor', 'scanner-worker');
		check('the page read is asked for through ensureContentScript',
			/await ensureContentScript\(tab\.id\);/.test(collector));
		check('ensureContentScript is the AT-safe choke point',
			/async function ensureContentScript\(tabId\) \{\s*await assertPageTouchAllowed\(\);/.test(worker));
		check('a refusal comes back as an answer rather than a thrown scan error',
			/reason: 'at-safe'/.test(collector));
		check('the content-script route is read-only and draws nothing',
			/case 'scanner:ai-page-context':/.test(fs.readFileSync(path.join(ROOT, 'content', 'content-script.js'), 'utf8')));
		const contentScript = fs.readFileSync(path.join(ROOT, 'content', 'content-script.js'), 'utf8');
		// The page collectors run from aiPageContext to the image locator,
		// which alone may scroll, so an image can be cut from a capture.
		const collectorFn = ['aiPageContext', 'aiImageContexts'].map(name => functionSource(name, 'scanner-content')).join('\n');
		const locatorFn = functionSource('aiLocateImage', 'scanner-content');
		check('the page collector focuses nothing and draws nothing',
			locatorFn !== '' && collectorFn.length > 100 && !/\.focus\(|drawOverlay|scrollIntoView/.test(collectorFn));
		check('the image locator focuses nothing and draws nothing',
			locatorFn.length > 100 && !/\.focus\(|drawOverlay/.test(locatorFn));
		const contentEntries = (() => {
			const bundle = worker.slice(worker.indexOf('const CONTENT_FILES = ['), worker.indexOf('const HELPER_FILES = ['));
			return bundle.split('\n')
				.map(line => line.trim())
				.filter(line => line.indexOf('//') !== 0)
				.map(line => (/'([^']+)'/.exec(line) || [, ''])[1])
				.filter(Boolean);
		})();
		check('the AI client is deliberately absent from the page bundle',
			contentEntries.indexOf('shared/ai-page-context.js') !== -1
			&& !contentEntries.some(entry => /fettle-ai\.js|ai-scanner\.js/.test(entry)));
		check('the identifier stays out of the page bundle too — it judges in the worker',
			!contentEntries.some(entry => /franc/.test(entry)), contentEntries.join(', '));
		const imports = worker.slice(worker.indexOf('importScripts('), worker.indexOf(');', worker.indexOf('importScripts(')));
		check('the worker loads the identifier before the module that asks it',
			imports.indexOf("'/vendor/franc.js'") !== -1
			&& orderedIn(imports, "'/vendor/franc.js'", "'/shared/ai-page-context.js'"),
			imports.slice(0, 80));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI language-of-parts checks passed');
	process.exit(failures ? 1 : 0);
}());
