/* Focused smoke for the alt-text context check (WCAG 1.1.1), the text-only
   second opinion on image text alternatives.

   The service never sees an image. What travels for each one is words: its
   text alternative and how it is marked, its file name with every part of
   its address removed, the caption and text beside it, the link, button,
   figure and page region it sits in, a size bucket, the complexity flag,
   how often it repeats, and whatever the pattern checks in
   shared/check-detect.js already raised. What comes back is one untagged advisory pseudo-rule,
   which shared/export.js can never turn into a finding.

   Driven end to end against tests/js/helpers/openai-mock.js, with jsdom for
   the page half. What is pinned here:
     - the manifest entry: Scanner, Testing coach family, no pixels, no
       addresses, and the two inputs the auditor can leave out;
     - the page half: which images are gathered, the cap, and a file name
       that never carries its address;
     - the golden context: the declared fields and nothing else, with no
       image address anywhere in the request;
     - the prompt says the image cannot be seen and asks for no replacement;
     - the unequal rule: an image marked as decorative that may carry
       meaning becomes a review item at either confidence; an alt text that
       may not fit the image's purpose, and alt text on an image that is
       probably decorative, only at high confidence;
     - `plausible`, `cannot-tell`, the other low-confidence readings, a
       verdict outside the schema and an ungrounded quote render nothing;
     - the Testing coach off, or the feature off, refuses before anything
       leaves the machine;
     - advisory by construction: no WCAG tags, normalises advisory, an export
       refuses it as a finding and keeps it as a manual-check pointer.

   Run: node extension/tests/smoke_ai_alt_text.js   (requires jsdom at the repo root) */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { JSDOM } = require('jsdom');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerAiPageContext = require(path.join(ROOT, 'shared', 'ai-page-context.js'));
const ScannerNormalise = require(path.join(ROOT, 'shared', 'normalise.js'));
const ScannerReviewGuidance = require(path.join(ROOT, 'shared', 'review-guidance.js'));
const ScannerExport = require(path.join(ROOT, 'shared', 'export.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));
const { stripJsComments, sourceMatches, bracedBlockAfter } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));

const FEATURE = ScannerAiScanner.FEATURES.ALT_TEXT;
const RULE_ID = ScannerAiScanner.RULE_IDS.ALT_TEXT;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the page -----------------------------------------------------------
const IMAGE_HOST = 'cdn.example.test';
const IMAGE_FOLDER = 'private-assets';
const IMAGE_TOKEN = 'token=s3cr3t';
const PAGE = `<!doctype html><html lang="en-GB"><head><title>Fair day</title></head><body>
	<main>
		<h1>Fair day</h1>
		<a href="/"><img id="logo" src="https://${IMAGE_HOST}/${IMAGE_FOLDER}/brand/logo-mark.svg?${IMAGE_TOKEN}#frag" alt="Example Organisation logo"></a>
		<h2>Getting here</h2>
		<p>Follow the signs from the station. <img id="route" src="https://${IMAGE_HOST}/${IMAGE_FOLDER}/route.png?${IMAGE_TOKEN}" alt="Walking route from the station" width="600" height="400"> The walk takes ten minutes.</p>
		<figure>
			<img id="atrium" src="https://${IMAGE_HOST}/${IMAGE_FOLDER}/IMG_2231.jpg" alt="IMG_2231" width="640" height="360">
			<figcaption>Visitors in the library atrium</figcaption>
		</figure>
		<a href="/book"><img id="arrow" src="/icons/arrow.png" alt="" width="16" height="16"> Book a place</a>
		<figure>
			<img id="chart" src="/img/sales-chart.png" alt="" width="640" height="360">
			<figcaption>Sales by quarter</figcaption>
		</figure>
		<img id="flourish" src="/img/flourish.png" alt="">
		<img id="unnamed" src="/img/no-alt.png">
	</main>
</body></html>`;

const dom = new JSDOM(PAGE, { url: 'https://www.example.test/fair-day?visitor=42' });
const images = ScannerAiPageContext.collectImageContexts(dom.window.document);
const byId = id => images.find(entry => entry.selector === `#${id}`);

check('images carrying alt text are gathered',
	!!byId('logo') && !!byId('route') && !!byId('atrium'),
	images.map(entry => entry.selector).join(' | '));
check('a decorative image with nothing flagged against it is left out',
	!byId('flourish') && !byId('arrow'));
check('an image marked as decorative that a pattern check flagged is gathered with its marking',
	!!byId('chart') && byId('chart').emptyAlt === true && byId('chart').inFigure === true && byId('chart').hasCaption === true);
check('an image with no alt attribute is left to the engine', !byId('unnamed'));
check('each image carries a file name and no part of its address',
	byId('logo').fileName === 'logo-mark.svg' && byId('route').fileName === 'route.png' && byId('atrium').fileName === 'IMG_2231.jpg');
check('the caption, the text beside the image and the nearest heading are gathered',
	byId('atrium').caption === 'Visitors in the library atrium'
	&& /Follow the signs from the station/.test(byId('route').nearbyText)
	&& byId('route').heading === 'Getting here' && byId('logo').heading === 'Fair day');
check('a linked image records that it is the link’s only content',
	byId('logo').insideLink === true && byId('logo').onlyContentOfLink === true && byId('route').insideLink === false);
check('the rendered size travels as a bucket, never as measurements',
	byId('route').sizeBucket === 'large' && byId('logo').sizeBucket === 'unknown');
check('what the pattern checks raised travels with the image',
	byId('atrium').flags.indexOf('file-name-alt') !== -1 && byId('atrium').notes.length === byId('atrium').flags.length
	&& byId('logo').flags.indexOf('linked-image-describes-picture') !== -1);
check('fileNameOnly cuts an address down to a name, and a name stays a name',
	ScannerAiPageContext.fileNameOnly(`https://${IMAGE_HOST}/${IMAGE_FOLDER}/route.png?${IMAGE_TOKEN}`) === 'route.png'
	&& ScannerAiPageContext.fileNameOnly('route.png') === 'route.png');

const floodDom = new JSDOM('<!doctype html><body>'
	+ Array.from({ length: 40 }, (_, i) => `<img src="/img/photo-${i}.jpg" alt="Stall number ${i} at the freshers fair">`).join('')
	+ '</body>', { url: 'https://www.example.test/flood' });
check('gathering stops at the manifest’s twenty images',
	ScannerAiPageContext.collectImageContexts(floodDom.window.document).length === ScannerAiPageContext.IMAGE_CAP
	&& ScannerAiPageContext.IMAGE_CAP === FettleAi.featureById(FEATURE).cap.items);
{
	// Punctuation outside the fixed ASCII set still separates words: the
	// context and the pattern check read "Sales/2024 chart" against the
	// caption "Sales 2024 chart" by one rule, so they agree.
	const slashDom = new JSDOM('<!doctype html><body><figure><img id="sales" src="/img/sales.png" alt="Sales/2024 chart">'
		+ '<figcaption>Sales 2024 chart</figcaption></figure></body>', { url: 'https://www.example.test/sales' });
	const sales = ScannerAiPageContext.collectImageContexts(slashDom.window.document).find(entry => entry.selector === '#sales');
	check('alt text that repeats its caption is read as repeating it by the context and by the flag alike',
		!!sales && sales.repeatsNearbyText === true && sales.flags.indexOf('repeats-caption') !== -1,
		JSON.stringify(sales && { repeats: sales.repeatsNearbyText, flags: sales.flags }));
}
check('the alt text cap matches the manifest',
	ScannerAiPageContext.IMAGE_ALT_CAP === FettleAi.featureById(FEATURE).cap.charsPerItem);

// ---- the manifest entry ---------------------------------------------------
{
	const entry = FettleAi.featureById(FEATURE);
	check('the manifest names the feature for the Scanner’s Testing coach',
		!!entry && entry.id === 'alt-text-context-check' && entry.product === 'scanner' && entry.family === 'coach');
	check('the manifest declares page content and neither pixels nor addresses',
		entry.sendsPageContent === true && entry.sendsPixels === false && entry.sendsUrls === false);
	check('the manifest rules out pixels, image addresses and screenshots by name',
		['imagePixels', 'imageAddresses', 'pageAddresses', 'screenshots'].every(field => entry.excludes.indexOf(field) !== -1));
	check('the file name and the surrounding text are inputs the auditor can leave out',
		JSON.stringify(entry.options.map(option => option.id).sort()) === JSON.stringify(['imageFileNames', 'imageSurroundingText']));
	check('the feature is off until the Testing coach and its own switch are on',
		FettleAi.featureEnabled(FettleAi.resolveConfig({ preferences: { enabled: true, features: { [FEATURE]: true } } }), FEATURE) === false
		&& FettleAi.featureEnabled(FettleAi.resolveConfig({ preferences: { enabled: true, coach: true, features: {} } }), FEATURE) === false);
}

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

function answer(list) {
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ images: list }) }, finish_reason: 'stop' }] } };
}

function normaliseRule(rule) {
	return ScannerNormalise.normaliseAxeResults({ violations: [], incomplete: [rule] }, {
		pageUrl: 'https://www.example.test/fair-day',
		pageTitle: 'Fair day',
		browser: { name: 'Google Chrome', version: '138' },
		descriptions: {},
		recommendations: {},
		reviewGuidance: ScannerReviewGuidance.REVIEW_GUIDANCE,
		reviewRuleIds: [],
		capturedAt: '2026-10-06T09:00:00.000Z',
	}).needsReview;
}

const LOGO = images.indexOf(byId('logo'));
const ROUTE = images.indexOf(byId('route'));
const ATRIUM = images.indexOf(byId('atrium'));
const CHART = images.indexOf(byId('chart'));
const DECLARED = ['altTexts', 'imageFileNames', 'imageSurroundingText', 'imageLinkContext', 'imageControlContext',
	'imageMarkings', 'imageFigures', 'imageRegions', 'imageSizeBuckets', 'imageComplexity', 'imageRepeats',
	'imageGallery', 'imageTextDuplicates', 'altDetectorNotes', 'imageHeadings', 'pageTitle', 'pageLanguage'];
const PAGE_FIELDS = ['pageTitle', 'pageLanguage'];

(async function main() {
	console.log('AI alt-text context check (text only)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewAltText({ client: clientFor(mock, config), config, images, pageTitle: 'Fair day', pageLanguage: 'en-GB' });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildAltTextContext(images, 'Fair day', config, 'en-GB');
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the manifest declares exactly the fields the check builds',
			JSON.stringify(declared.slice().sort()) === JSON.stringify(DECLARED.slice().sort()));
		check('the context carries the declared fields and nothing else',
			JSON.stringify(Object.keys(built.context).sort()) === JSON.stringify(DECLARED.slice().sort()),
			Object.keys(built.context).join(', '));
		check('one entry per image in every per-image field',
			DECLARED.filter(field => !PAGE_FIELDS.includes(field)).every(field => built.context[field].length === images.length));
		check('the page title and the page\'s declared language travel once',
			built.context.pageTitle === 'Fair day' && built.context.pageLanguage === 'en-GB');
		check('how an image is marked, and the figure and region it sits in, travel',
			built.context.imageMarkings[CHART].emptyAlt === true && built.context.imageMarkings[ROUTE].emptyAlt === false
			&& built.context.imageFigures[CHART].inFigure === true && built.context.imageFigures[CHART].hasCaption === true
			&& built.context.imageFigures[LOGO].inFigure === false
			&& built.context.imageRegions[ROUTE].region === 'main',
			JSON.stringify({ markings: built.context.imageMarkings[CHART], figures: built.context.imageFigures[CHART] }));
		check('the button, repeat, gallery and duplicate-text facts travel for every image',
			built.context.imageControlContext[LOGO].insideButton === false
			&& built.context.imageRepeats.every(item => item.count === 1)
			&& built.context.imageGallery.every(item => Number.isInteger(item.otherImages))
			&& built.context.imageTextDuplicates.every(item => typeof item.repeatsNearbyText === 'boolean'));
		check('one file name gathered twice counts as one image repeated',
			ScannerAiScanner.buildAltTextContext([images[ROUTE], images[ROUTE]], 'Fair day', config).context.imageRepeats
				.every(item => item.count === 2));
		check('the alt text travels with the element and attribute it came from',
			built.context.altTexts[ROUTE].alt === 'Walking route from the station'
			&& built.context.altTexts[ROUTE].element === 'img' && built.context.altTexts[ROUTE].from === 'alt');
		check('the link context, size bucket and pattern-check notes travel',
			built.context.imageLinkContext[LOGO].onlyContentOfLink === true
			&& built.context.imageSizeBuckets[ROUTE].size === 'large'
			&& built.context.altDetectorNotes[ATRIUM].notes.length > 0);

		const prompt = String(body.messages[1].content);
		const system = String(body.messages[0].content);
		const wire = JSON.stringify(body);
		check('the file name travels', prompt.indexOf('route.png') !== -1 && prompt.indexOf('logo-mark.svg') !== -1);
		check('no image address travels: no host, folder, query or scheme',
			wire.indexOf(IMAGE_HOST) === -1 && wire.indexOf(IMAGE_FOLDER) === -1 && wire.indexOf(IMAGE_TOKEN) === -1
			&& wire.indexOf('s3cr3t') === -1 && !/https?:\/\/[^"\\]*example\.test/.test(wire));
		check('the page address does not travel', wire.indexOf('visitor=42') === -1 && wire.indexOf('www.example.test') === -1);
		check('no image markup or selector travels',
			wire.indexOf('<img') === -1 && wire.indexOf('#route') === -1 && wire.indexOf('src=') === -1);
		check('no pixel data and no image part is in the request',
			wire.indexOf('image_url') === -1 && wire.indexOf('data:image') === -1
			&& body.messages.every(message => typeof message.content === 'string'));
		check('an address handed in as a file name is cut down before it travels',
			(() => {
				const leaked = ScannerAiScanner.buildAltTextContext(
					[Object.assign({}, images[ROUTE], { fileName: `https://${IMAGE_HOST}/${IMAGE_FOLDER}/route.png?${IMAGE_TOKEN}` })], 'Fair day', config);
				return leaked.context.imageFileNames[0].fileName === 'route.png';
			})());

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
		check('the prompt says plainly that no image can be seen',
			/You cannot see any image/.test(ScannerAiScanner.PROMPTS[FEATURE]));
		check('the prompt names each purpose an image can have',
			['informative image', 'only content of a link or button', 'decorative image', 'chart, map or diagram', 'image of text']
				.every(phrase => ScannerAiScanner.PROMPTS[FEATURE].indexOf(phrase) !== -1));
		check('the prompt rules out replacement alt text and pass or fail',
			/Do not write replacement alt text/.test(ScannerAiScanner.PROMPTS[FEATURE])
			&& /do not say that an image passes or fails/.test(ScannerAiScanner.PROMPTS[FEATURE]));
		check('the prompt names the cases a model over-flags',
			/Wording that reads oddly is often right/.test(ScannerAiScanner.PROMPTS[FEATURE]));

		const itemSchema = ScannerAiScanner.SCHEMAS[FEATURE].properties.images.items;
		check('the verdict is a closed set of five',
			JSON.stringify(itemSchema.properties.verdict.enum.slice().sort()) === JSON.stringify(['alt-may-not-match-purpose',
				'alt-present-but-probably-decorative', 'cannot-tell', 'marked-decorative-but-may-carry-meaning', 'plausible'])
			&& JSON.stringify(ScannerAiScanner.ALT_TEXT_VERDICTS) === JSON.stringify(itemSchema.properties.verdict.enum));
		check('every verdict that can render is in the closed set, and plausible and cannot-tell never render',
			Object.keys(ScannerAiScanner.ALT_TEXT_SHOWN_AT).every(verdict => ScannerAiScanner.ALT_TEXT_VERDICTS.includes(verdict))
			&& !('plausible' in ScannerAiScanner.ALT_TEXT_SHOWN_AT) && !('cannot-tell' in ScannerAiScanner.ALT_TEXT_SHOWN_AT));
		check('the reply has no field a replacement alt text could arrive in',
			JSON.stringify(Object.keys(itemSchema.properties).sort())
				=== JSON.stringify(['confidence', 'evidence_quote', 'index', 'purpose', 'reason', 'verdict', 'what_to_check']));
		await mock.close();
	}

	// ---- 2. An input the auditor left out does not travel -----------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor({
			preferences: {
				enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model',
				features: { [FEATURE]: true },
				contextOptions: { [FEATURE]: { imageFileNames: false, imageSurroundingText: false } },
			},
		}), { baseUrl: mock.url });
		await ScannerAiScanner.reviewAltText({ client: clientFor(mock, config), config, images, pageTitle: 'Fair day' });
		const wire = JSON.stringify(mock.requests[0] && mock.requests[0].body);
		const built = ScannerAiScanner.buildAltTextContext(images, 'Fair day', config);
		check('with both inputs off, neither field is built',
			!('imageFileNames' in built.context) && !('imageSurroundingText' in built.context)
			&& 'altTexts' in built.context,
			Object.keys(built.context).join(', '));
		check('with both inputs off, no file name and no caption travels',
			wire.indexOf('route.png') === -1 && wire.indexOf('Visitors in the library atrium') === -1
			&& wire.indexOf('Walking route from the station') !== -1);
		await mock.close();
	}

	// ---- 3. Which verdicts become review items ----------------------------
	{
		const mock = await startMockAi({
			completions: answer([
				{ index: LOGO, purpose: 'functional', verdict: 'alt-may-not-match-purpose', confidence: 'high', reason: 'The link has no other text, and this names the picture rather than where the link goes.', what_to_check: 'where the link leads', evidence_quote: 'Example Organisation logo' },
				{ index: ATRIUM, purpose: 'decorative', verdict: 'alt-present-but-probably-decorative', confidence: 'high', reason: 'The caption already describes the scene.', what_to_check: '', evidence_quote: 'Visitors in the library atrium' },
				// Marked as decorative and possibly carrying meaning: shown even
				// at low confidence.
				{ index: CHART, purpose: 'complex', verdict: 'marked-decorative-but-may-carry-meaning', confidence: 'low', reason: 'A captioned figure about sales may hold figures a reader needs.', what_to_check: 'what the chart shows', evidence_quote: 'Sales by quarter' },
				{ index: ROUTE, purpose: 'informative', verdict: 'cannot-tell', confidence: 'high', reason: 'It depends on what the map shows.', what_to_check: 'the route', evidence_quote: 'Walking route from the station' },
				// A verdict about an image that was never sent is dropped whole.
				{ index: 41, purpose: 'functional', verdict: 'alt-may-not-match-purpose', confidence: 'high', reason: 'x', what_to_check: '', evidence_quote: 'Example Organisation logo' },
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewAltText({ client: clientFor(mock, config), config, images, pageTitle: 'Fair day' });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('one advisory rule carries the three readings worth a look',
			!!result.rule && result.rule.nodes.length === 3 && result.askedCount === images.length, JSON.stringify(result.rule));
		const logoNode = result.rule.nodes.find(node => node.target[0] === '#logo');
		const atriumNode = result.rule.nodes.find(node => node.target[0] === '#atrium');
		const chartNode = result.rule.nodes.find(node => node.target[0] === '#chart');
		check('an alt text that may not fit the purpose quotes it, names the purpose, gives the reason and names what to look at',
			!!logoNode && logoNode.failureSummary.includes('Example Organisation logo')
			&& logoNode.failureSummary.includes('names the picture rather than where the link goes')
			&& logoNode.failureSummary.includes('where the link leads'), logoNode && logoNode.failureSummary);
		check('alt text on a probably decorative image is worded as that, with no empty pointer',
			!!atriumNode && atriumNode.failureSummary.includes('IMG_2231')
			&& !/Look at:/.test(atriumNode.failureSummary), atriumNode && atriumNode.failureSummary);
		check('a decorative marking that may hide meaning is shown at low confidence and says so',
			!!chartNode && chartNode.failureSummary.includes('A captioned figure about sales may hold figures a reader needs.')
			&& chartNode.failureSummary.includes('what the chart shows'), chartNode && chartNode.failureSummary);
		check('each reading records its verdict, confidence and purpose',
			result.readings.some(reading => reading.index === CHART && reading.verdict === 'marked-decorative-but-may-carry-meaning'
				&& reading.confidence === 'low' && reading.purpose === 'complex'));
		check('the rule’s help says the images were not seen',
			result.rule.help === ScannerAiScanner.ALT_TEXT_HELP);
		check('a cannot-tell answer adds nothing',
			!result.rule.nodes.some(node => node.target[0] === '#route'));
		check('no review item says pass or fail',
			result.rule.nodes.every(node => !/\b(pass|passes|fail|fails|failure)\b/i.test(node.failureSummary)));
		check('the rule carries no WCAG tag, which is what makes it advisory',
			Array.isArray(result.rule.tags) && result.rule.tags.length === 0);
		check('the rule is the one shared/review-guidance.js maps',
			result.rule.id === RULE_ID && !!ScannerReviewGuidance.REVIEW_GUIDANCE[RULE_ID]);
		await mock.close();
	}

	// ---- 4. Answers that render nothing ------------------------------------
	{
		const cases = [
			['a pass that is all cannot-tell', images.map((entry, index) => ({ index, purpose: 'cannot-tell', verdict: 'cannot-tell', confidence: 'high', reason: 'It depends on the picture.', what_to_check: '', evidence_quote: entry.alt }))],
			['a pass that is all plausible', images.map((entry, index) => ({ index, purpose: 'informative', verdict: 'plausible', confidence: 'high', reason: 'It fits the context.', what_to_check: '', evidence_quote: entry.alt }))],
			['a low-confidence alt text that may not fit the purpose', [{ index: LOGO, purpose: 'functional', verdict: 'alt-may-not-match-purpose', confidence: 'low', reason: 'Possibly the picture, not the destination.', what_to_check: '', evidence_quote: 'Example Organisation logo' }]],
			['a low-confidence probably decorative image', [{ index: ATRIUM, purpose: 'decorative', verdict: 'alt-present-but-probably-decorative', confidence: 'low', reason: 'Might repeat the caption.', what_to_check: '', evidence_quote: 'IMG_2231' }]],
			['an answer whose quote is not in the data', [{ index: CHART, purpose: 'complex', verdict: 'marked-decorative-but-may-carry-meaning', confidence: 'high', reason: 'x', what_to_check: '', evidence_quote: 'A phrase that appears nowhere on the page.' }]],
			['an empty answer', []],
		];
		for (const [label, list] of cases) {
			const mock = await startMockAi({ completions: answer(list) });
			const config = Object.assign(configFor(), { baseUrl: mock.url });
			const result = await ScannerAiScanner.reviewAltText({ client: clientFor(mock, config), config, images, pageTitle: 'Fair day' });
			check(`${label} produces nothing to review`,
				result.ok === true && result.rule === null && result.readings.length === 0, JSON.stringify(result));
			await mock.close();
		}
		// A verdict outside the closed set never reaches the reader.
		const mock = await startMockAi({ completions: answer([{ index: LOGO, purpose: 'functional', verdict: 'likely-problem', confidence: 'high', reason: 'x', what_to_check: '', evidence_quote: 'Example Organisation logo' }]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const retired = await ScannerAiScanner.reviewAltText({ client: clientFor(mock, config), config, images, pageTitle: 'Fair day' });
		check('a verdict outside the closed set is refused and renders nothing',
			retired.ok === false && retired.reason === 'schema-refused' && !retired.rule, JSON.stringify(retired));
		await mock.close();
	}

	// ---- 5. Refusals --------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });

		const coachOff = Object.assign(configFor({
			preferences: { enabled: true, coach: false, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true } },
		}), { baseUrl: mock.url });
		const coachRefused = await ScannerAiScanner.reviewAltText({ client: clientFor(mock, coachOff), config: coachOff, images, pageTitle: 'Fair day' });
		check('with the Testing coach off, the check refuses',
			coachRefused.ok === false && coachRefused.reason === 'disabled', JSON.stringify(coachRefused));

		const featureOff = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const featureRefused = await ScannerAiScanner.reviewAltText({ client: clientFor(mock, featureOff), config: featureOff, images, pageTitle: 'Fair day' });
		check('a feature the auditor has not switched on refuses',
			featureRefused.ok === false && featureRefused.reason === 'disabled');

		const aiOff = Object.assign(configFor({
			preferences: { enabled: false, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: { [FEATURE]: true } },
		}), { baseUrl: mock.url });
		const aiRefused = await ScannerAiScanner.reviewAltText({ client: clientFor(mock, aiOff), config: aiOff, images, pageTitle: 'Fair day' });
		check('with AI off altogether, the check refuses', aiRefused.ok === false);

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.reviewAltText({ client: clientFor(mock, config), config, images: [], pageTitle: 'Fair day' });
		check('a page with no image text to read asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence', JSON.stringify(nothing));
		check('no refusal reached the service', mock.requests.length === 0, `${mock.requests.length} request(s)`);
		await mock.close();
	}

	// ---- 6. Advisory all the way into the export ----------------------------
	{
		const rule = {
			id: RULE_ID,
			tags: [],
			help: ScannerAiScanner.ALT_TEXT_HELP,
			helpUrl: '',
			impact: null,
			nodes: [{
				target: ['#logo'],
				html: '<img id="logo" alt="Example Organisation logo">',
				failureSummary: 'AI second opinion, from the wording alone – the alt text may not fit what the image is for: “Example Organisation logo”. The context suggests the only content of a link or button. It names the picture rather than where the link goes.',
			}],
		};
		const review = normaliseRule(rule);
		check('the pseudo-rule normalises into one needs-review result', review.length === 1);
		const finding = review[0];
		check('it is advisory because it maps to no WCAG criterion',
			finding.advisory === true && finding.wcagCriteria.length === 0);
		check('it carries the review guidance and the mapped checklist question',
			finding.checkGuidance === ScannerReviewGuidance.REVIEW_GUIDANCE[RULE_ID].check
			&& finding.workbenchQuestions.indexOf('q-p1-alttext-exists') !== -1,
			finding.checkGuidance);

		const session = {
			scannerVersion: '0.1.0',
			engineVersion: '4.12.1',
			browser: { name: 'Google Chrome', version: '138' },
			samplePlan: [],
			pages: { 'https://www.example.test/fair-day': { url: 'https://www.example.test/fair-day', title: 'Fair day', scannedAt: '2026-10-06T09:00:00.000Z', elementTypes: [], violationCount: 0 } },
			findings: [finding],
			guided: null,
		};

		const unresolved = ScannerExport.buildScannerExport(session, { exportedAt: '2026-10-06T10:00:00.000Z' });
		check('an unresolved advisory item exports no finding', unresolved.findings.length === 0);
		check('it exports as a manual-check pointer instead',
			unresolved.manualChecks.length === 1
			&& unresolved.manualChecks[0].questions.indexOf('q-p1-alttext-exists') !== -1);

		const confirmed = JSON.parse(JSON.stringify(session));
		confirmed.findings[0].resolution = { outcome: 'finding', at: '2026-10-06T09:30:00.000Z' };
		const confirmedExport = ScannerExport.buildScannerExport(confirmed, { exportedAt: '2026-10-06T10:00:00.000Z' });
		check('confirming it still exports no finding', confirmedExport.findings.length === 0);
		check('confirming it keeps the pointer, so the judgement is not lost',
			confirmedExport.manualChecks.length === 1);
		check('the export validates', ScannerExport.validateScannerExport(confirmedExport).length === 0,
			ScannerExport.validateScannerExport(confirmedExport).join(' | '));
	}

	// ---- 7. The wiring that puts it in front of the auditor ------------------
	//
	// The worker, the content script and the panel talk over extension
	// messaging, which does not run under Node, so the route from the panel's
	// action through the worker's call to the content script's image gathering
	// cannot be observed here. These checks read that route as source instead:
	// comments are stripped, whitespace is collapsed, and only the names the
	// route depends on are pinned, never the wording of the copy.
	{
		const readSource = relative => stripJsComments(fs.readFileSync(path.join(ROOT, relative), 'utf8'));
		const worker = readSource(path.join('background', 'service-worker.js'));
		const content = readSource(path.join('content', 'content-script.js'));
		const panel = readSource(path.join('sidepanel', 'sidepanel.js'));
		const altTextBranch = bracedBlockAfter(worker, 'feature === ScannerAiScanner.FEATURES.ALT_TEXT)');
		check('the worker runs the check from the gathered images and applies it as an advisory rule',
			sourceMatches(altTextBranch, /reviewAltText\(\s*\{[^}]*\bimages:\s*page\.images\b/)
			&& sourceMatches(altTextBranch, /applyAiAdvisoryRule\(\s*result\.rule\b/), altTextBranch.slice(0, 200));
		check('the content script gathers the images with their rendered size',
			sourceMatches(content, /\bimages:[^;]*?collectImageContexts\(\s*document\s*,\s*\{\s*sizeOf:\s*renderedSizeOf\b/));
		check('the panel offers the check among the AI review actions',
			sourceMatches(panel, /feature:\s*ScannerAiScanner\.FEATURES\.ALT_TEXT\s*,\s*label:\s*contentText\(\s*'ai\.advisory\.action\.altText'\s*\)/));
		const catalogue = ScannerContent.CATALOGUE;
		// Read from the panel's field-label table: a field that carries the
		// same concept as another shares that field's label key.
		check('every field the manifest declares has a plain label for the disclosure',
			FettleAi.featureById(FEATURE).sends.every(field => {
				const mapped = new RegExp(`\\b${field}:\\s*contentText\\(\\s*'(ai\\.panel\\.field\\.[A-Za-z]+)'\\s*\\)`).exec(panel);
				return Boolean(mapped) && Object.prototype.hasOwnProperty.call(catalogue, mapped[1]);
			}));
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI alt-text context checks passed');
	process.exit(failures ? 1 : 0);
}());
