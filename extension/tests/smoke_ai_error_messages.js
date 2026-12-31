/* Focused smoke for the error-message second opinion (AI catalogue F23,
   WCAG 3.3.1 / 3.3.3).

   The gather is the new work: the auditor triggers real errors on the forms
   stage, and shared/ai-page-context.js reads what is showing — each message,
   the field it belongs to, whether the two are joined programmatically, and
   what the field declares it accepts. What the auditor typed is excluded by
   the manifest and never collected.

   Driven end to end against tests/js/helpers/openai-mock.js, with jsdom for
   the page half. What is pinned here:
     - the gather: shown messages only, their fields, their associations and
       their constraints, capped at the manifest's fifteen;
     - no field value ever leaves the page;
     - the golden context: only the four declared fields;
     - only a negative reading renders; a message that does everything the
       criterion asks renders nothing;
     - a quote that is not in the data drops the reading whole;
     - refusals reach the service zero times;
     - the run emits no rule and stores nothing.

   Run: node extension/tests/smoke_ai_error_messages.js   (requires jsdom at the repo root) */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { JSDOM } = require('jsdom');
const FettleAi = require(path.join(ROOT, 'shared', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'shared', 'ai-scanner.js'));
const ScannerAiPageContext = require(path.join(ROOT, 'shared', 'ai-page-context.js'));
const { startMockAi } = require(path.join(REPO, 'tests', 'js', 'helpers', 'openai-mock.js'));

const FEATURE = ScannerAiScanner.FEATURES.ERROR_MESSAGES;

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// The page as it stands after the auditor triggered the errors themselves.
const SECRET_VALUE = 'Ratcliffe-on-Soar';
const PAGE = `<!doctype html><html lang="en-GB"><body>
	<form>
		<label for="email">Email address</label>
		<input id="email" type="email" required aria-invalid="true" aria-describedby="email-error" value="not-an-address">
		<p id="email-error" class="form-error">Enter an email address in the correct format, like name@example.com</p>

		<label for="town">Town</label>
		<input id="town" aria-errormessage="town-error" value="${SECRET_VALUE}">
		<span id="town-error" role="alert">Error</span>

		<label for="dob">Date of birth</label>
		<input id="dob" type="date" required minlength="10">
		<p class="field-error">Enter your date of birth</p>

		<p id="future" class="error-message" hidden>A message that is not showing yet.</p>
		<p class="notice">Your application has been saved.</p>
	</form>
</body></html>`;

const dom = new JSDOM(PAGE, { url: 'https://example.test/apply' });
const messages = ScannerAiPageContext.collectErrorMessages(dom.window.document);

check('every shown validation message is collected', messages.length === 3,
	messages.map(entry => entry.message).join(' | '));
check('a message that is not showing is never collected',
	!messages.some(entry => /not showing yet/.test(entry.message)));
check('an ordinary notice is not read as a validation message',
	!messages.some(entry => /application has been saved/.test(entry.message)));
check('each message carries the label of its own field',
	messages.some(entry => entry.fieldLabel === 'Email address')
	&& messages.some(entry => entry.fieldLabel === 'Town')
	&& messages.some(entry => entry.fieldLabel === 'Date of birth'),
	messages.map(entry => entry.fieldLabel).join(' | '));
check('an aria-errormessage join is recorded as one',
	messages.some(entry => entry.associationKind === 'aria-errormessage'));
check('an aria-describedby join is recorded as one',
	messages.some(entry => entry.associationKind === 'aria-describedby'));
check('a message with nothing joining it to its field says so',
	messages.some(entry => entry.associated === false && entry.fieldLabel === 'Date of birth'));
check('the field’s declared constraints are collected',
	messages.some(entry => entry.constraints.indexOf('required') !== -1 && entry.constraints.indexOf('type email') !== -1),
	JSON.stringify(messages.map(entry => entry.constraints)));
check('what the auditor typed is never collected',
	JSON.stringify(messages).indexOf(SECRET_VALUE) === -1);

// The manifest's cap holds however many messages a page shows.
const floodDom = new JSDOM('<!doctype html><body><form>'
	+ Array.from({ length: 30 }, (_, i) => `<label for="f${i}">Field ${i}</label><input id="f${i}"><p class="error">Message number ${i} is showing.</p>`).join('')
	+ '</form></body>', { url: 'https://example.test/flood' });
check('the gather stops at the manifest’s fifteen messages',
	ScannerAiPageContext.collectErrorMessages(floodDom.window.document).length === ScannerAiPageContext.ERROR_CAP);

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
	return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ messages: list }) }, finish_reason: 'stop' }] } };
}

// The index each fixture message ended up at, so the answers below name the
// message they are about rather than a position that could drift.
function indexOf(pattern) {
	return messages.findIndex(entry => pattern.test(entry.message));
}
const EMAIL = indexOf(/correct format/);
const TOWN = indexOf(/^Error$/);
const DOB = indexOf(/date of birth/);

(async function main() {
	console.log('AI error-message quality (F23)');

	// ---- 1. The golden context ------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		await ScannerAiScanner.reviewErrorMessages({ client: clientFor(mock, config), config, messages });

		const body = mock.requests[0] && mock.requests[0].body;
		check('one request carries the whole pass', mock.requests.length === 1 && !!body);
		check('the answer is constrained to the feature’s schema',
			body.response_format.json_schema.name === FEATURE);

		const built = ScannerAiScanner.buildErrorMessageContext(messages, config);
		const declared = FettleAi.featureById(FEATURE).sends;
		check('the context carries only fields the manifest declares',
			Object.keys(built.context).every(field => declared.indexOf(field) !== -1),
			Object.keys(built.context).join(', '));
		check('every declared field is one entry per message',
			declared.every(field => built.context[field].length === messages.length));
		check('the association travels as a fact about the markup',
			built.context.fieldAssociations.some(entry => entry.via === 'aria-errormessage')
			&& built.context.fieldAssociations.some(entry => entry.programmaticallyAssociated === false));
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
		check('what the auditor typed never reaches the service', prompt.indexOf(SECRET_VALUE) === -1);
		check('the message text is fenced as data', /<<<AUDITPAD-DATA/.test(prompt));
		check('the manifest excludes field values outright',
			FettleAi.featureById(FEATURE).excludes.indexOf('fieldValues') !== -1);
		check('the manifest declares no web address for this feature',
			FettleAi.featureById(FEATURE).sendsUrls === false);
		await mock.close();
	}

	// ---- 2. Only a negative reading renders --------------------------------
	{
		const mock = await startMockAi({
			completions: answer([
				// Everything the criterion asks for: nothing to say.
				{
					index: EMAIL, identifies_field: true, describes_error: true, suggests_correction: 'yes',
					because: 'It names the field, the fault and the shape of a correct answer.',
					evidence_quote: 'Enter an email address in the correct format, like name@example.com',
				},
				{
					index: TOWN, identifies_field: false, describes_error: false, suggests_correction: 'not-applicable',
					because: 'One word naming neither the field nor the fault.', evidence_quote: 'Error',
				},
				{
					index: DOB, identifies_field: true, describes_error: false, suggests_correction: 'no',
					because: 'It names the field but not what is wrong with the entry.', evidence_quote: 'Enter your date of birth',
				},
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewErrorMessages({ client: clientFor(mock, config), config, messages });
		check('the run succeeds', result.ok === true, JSON.stringify(result));
		check('a message that does everything the criterion asks renders nothing',
			!result.readings.some(reading => /correct format/.test(reading.message)));
		check('two negative readings survive', result.readings.length === 2, JSON.stringify(result.readings));
		check('the three-way correction answer arrives as a boolean or not-applicable',
			result.readings.some(reading => reading.suggestsCorrection === 'not-applicable')
			&& result.readings.some(reading => reading.suggestsCorrection === false));
		check('each reading carries the message and its field label',
			result.readings.every(reading => reading.message && reading.fieldLabel));
		await mock.close();
	}

	// ---- 3. An ungrounded quote drops the reading whole --------------------
	{
		const mock = await startMockAi({
			completions: answer([
				{
					index: TOWN, identifies_field: false, describes_error: false, suggests_correction: 'no',
					because: 'Invented.', evidence_quote: 'A sentence that is nowhere on this page.',
				},
				// An answer about a message that was never sent.
				{
					index: 40, identifies_field: false, describes_error: false, suggests_correction: 'no',
					because: 'Invented.', evidence_quote: 'Error',
				},
			]),
		});
		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const result = await ScannerAiScanner.reviewErrorMessages({ client: clientFor(mock, config), config, messages });
		check('an answer whose quote is not in the data is dropped whole', result.readings.length === 0,
			JSON.stringify(result.readings));
		await mock.close();
	}

	// ---- 4. Refusals ------------------------------------------------------
	{
		const mock = await startMockAi({ completions: answer([]) });
		const off = Object.assign(configFor({
			preferences: { enabled: true, coach: true, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-model', features: {} },
		}), { baseUrl: mock.url });
		const refused = await ScannerAiScanner.reviewErrorMessages({ client: clientFor(mock, off), config: off, messages });
		check('a feature the auditor has not switched on refuses',
			refused.ok === false && refused.reason === 'disabled');

		const config = Object.assign(configFor(), { baseUrl: mock.url });
		const nothing = await ScannerAiScanner.reviewErrorMessages({ client: clientFor(mock, config), config, messages: [] });
		check('a page showing no error asks nothing',
			nothing.ok === false && nothing.reason === 'no-evidence');
		check('no refusal reached the service', mock.requests.length === 0);
		await mock.close();
	}

	// ---- 5. Nothing detected, nothing stored ------------------------------
	check('this feature emits no rule, so no answer can reach an export',
		ScannerAiScanner.RULE_IDS.ERROR_MESSAGES === undefined);
	check('the gather is a pure read: the page is unchanged',
		dom.window.document.querySelectorAll('[data-fettle], .fettle-ai').length === 0);

	console.log(failures ? `\nFAILED (${failures})` : '\nAll AI error-message checks passed');
	process.exit(failures ? 1 : 0);
}());
