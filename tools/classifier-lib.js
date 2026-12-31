/* Auditpad — what the classifier probe and the link-purpose bake-off share.

   Developer tooling only; no product file loads this. It holds the one
   link-purpose question a decision model is asked, the request and reply
   shapes of a decisions endpoint, the HTTP plumbing both commands use, and
   the rules that keep a key and a gold set out of the repository:

   - the key comes from FETTLE_AI_KEY alone, is refused on the command line,
     and every message that could echo it passes through
     FettleAi.safeProviderMessage first;
   - local data (a gold set, cached responses, frozen bands) may sit outside
     the repository or at a path git ignores, never at a path git could
     stage. */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));

const KEY_VARIABLE = 'FETTLE_AI_KEY';
const DEFAULT_CLASSIFIER_MODEL = 'typesafe/jev-1.13';
const DEFAULT_RECORD_DIR = path.join('docs', 'classifier-runs');
const DEFAULT_LOCAL_DIR = path.join('local', 'classifier');
const QUESTION_ID = 'purpose';
const LINK_PURPOSE_OPTIONS = Object.freeze(['clear', 'unclear', 'cannot_tell']);
const GOLD_LABELS = Object.freeze(['clear', 'unclear']);

// The link-purpose question as the plan's typed schema states it. The
// criteria name the conventional patterns a model over-flags, so they are
// part of the measured instrument and change only with a new bake-off.
const LINK_PURPOSE_QUESTION = Object.freeze({
	type: 'choice',
	instructions: 'A person hears `link_text` in a bare list of links, then in its sentence `surrounding_text`. Is the link\'s purpose clear enough?',
	criteria: Object.freeze({
		clear: 'Purpose is clear from the link text alone, or from its own sentence or list item. Conventional patterns such as a citation number are acceptable.',
		unclear: 'Purpose cannot be told from the link text or its immediate context, even with the destination path.',
		cannot_tell: 'The text and context given are not enough to decide.',
	}),
});

// An invented candidate, the only text the probe ever sends.
const PROBE_CANDIDATE = Object.freeze({
	linkText: 'Read more',
	surroundingText: 'The example service publishes its opening hours each week. Read more',
	destinationPath: '/example/opening-hours',
	sharedTextOnPage: true,
});

class Refusal extends Error {
	constructor(message, code) {
		super(message);
		this.exitCode = code || 1;
	}
}

function refuseKeyArgument(argv) {
	if (argv.some(argument => /^--?(key|api-?key|token|secret|pass|passphrase|password)(=|$)/i.test(argument))) {
		throw new Refusal(`This command does not take the key on the command line. Set ${KEY_VARIABLE} instead.`, 2);
	}
}

// --name value and --name=value; a bare --name is true only when listed.
function parseFlags(argv, known, switches) {
	const options = {};
	const allowedSwitches = switches || [];
	for (let index = 0; index < argv.length; index += 1) {
		const [flag, inline] = argv[index].split(/=(.*)/s);
		const name = /^--([a-z-]+)$/.exec(flag);
		if (!name) return null;
		if (allowedSwitches.includes(name[1]) && inline === undefined) { options[name[1]] = true; continue; }
		if (!known.includes(name[1])) return null;
		const value = inline !== undefined ? inline : argv[index += 1];
		if (value === undefined || value === '') return null;
		options[name[1]] = value;
	}
	return options;
}

// The address rule the products use for a key: https, or plain http to
// this machine only.
function checkedAddress(text, flag) {
	const verdict = FettleAi.modelListAddress(text);
	if (verdict === 'ok') {
		const url = new URL(text);
		if (url.username || url.password) throw new Refusal(`${flag} must not carry a user name or a password.`, 2);
		return String(text).replace(/\/+$/, '');
	}
	if (verdict === 'insecure') throw new Refusal(`${flag}: plain http is accepted only for a service on this machine. Use an https address.`, 2);
	throw new Refusal(`${flag} is not a web address.`, 2);
}

// The decisions endpoint sits beside the versioned chat root:
// …/api/v1 becomes …/api/alpha/decisions. Any other shape needs the
// address given outright.
function decisionsUrlFor(baseUrl, override) {
	if (override) return checkedAddress(override, '--decisions-url');
	const base = checkedAddress(baseUrl, '--base-url');
	const url = new URL(base);
	if (!/\/v1$/.test(url.pathname)) {
		throw new Refusal('The decisions address cannot be worked out from --base-url. Give it with --decisions-url.', 2);
	}
	url.pathname = url.pathname.replace(/\/v1$/, '/alpha/decisions');
	return url.toString().replace(/\/+$/, '');
}

// A moving alias cannot be measured once and trusted later.
function checkedClassifierModel(model) {
	const name = String(model || '').trim();
	if (!name) throw new Refusal('Name the classifier model with --classifier-model.', 2);
	if (name.startsWith('~') || /(^|[-/])latest$/i.test(name)) {
		throw new Refusal('--classifier-model must be a pinned model, such as typesafe/jev-1.13, not a moving alias.', 2);
	}
	return name;
}

function linkPurposeState(input) {
	const source = input || {};
	return {
		link_text: FettleAi.redact(source.linkText).slice(0, 200),
		surrounding_text: FettleAi.redact(source.surroundingText).slice(0, 200),
		destination_path: FettleAi.redact(source.destinationPath).slice(0, 200),
		same_text_on_page: source.sharedTextOnPage === true,
	};
}

function decisionRequest(model, state, providerPreferences) {
	const body = {
		model,
		state,
		questions: { [QUESTION_ID]: LINK_PURPOSE_QUESTION },
	};
	if (providerPreferences) Object.assign(body, providerPreferences);
	return body;
}

// Shape check of one decisions reply. Anything outside the declared
// options, or probabilities that do not sum to about one, is no answer.
function validateDecision(json) {
	if (!json || typeof json !== 'object') return { ok: false, reason: 'not-json' };
	const answer = json.answers && json.answers[QUESTION_ID];
	if (!answer || typeof answer !== 'object') return { ok: false, reason: 'no-answer' };
	if (answer.type !== 'choice') return { ok: false, reason: 'wrong-type' };
	if (!LINK_PURPOSE_OPTIONS.includes(answer.choice)) return { ok: false, reason: 'undeclared-choice' };
	const probabilities = answer.probabilities;
	if (!probabilities || typeof probabilities !== 'object') return { ok: false, reason: 'no-probabilities' };
	const keys = Object.keys(probabilities);
	if (keys.some(key => !LINK_PURPOSE_OPTIONS.includes(key))) return { ok: false, reason: 'undeclared-option' };
	const values = LINK_PURPOSE_OPTIONS.map(key => Number(probabilities[key] || 0));
	if (values.some(value => !Number.isFinite(value) || value < 0 || value > 1)) return { ok: false, reason: 'out-of-range' };
	const sum = values.reduce((total, value) => total + value, 0);
	if (Math.abs(sum - 1) > 0.02) return { ok: false, reason: 'does-not-sum-to-one' };
	const confidence = typeof answer.confidence === 'number' && answer.confidence >= 0 && answer.confidence <= 1 ? answer.confidence : null;
	const usage = json.usage && typeof json.usage === 'object' ? json.usage : {};
	return {
		ok: true,
		choice: answer.choice,
		probabilities: { clear: values[0], unclear: values[1], cannot_tell: values[2] },
		confidence,
		model: String(json.model || ''),
		provider: String(json.provider || ''),
		cost: typeof usage.cost === 'number' ? usage.cost : null,
		inputTokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : null,
	};
}

const RATE_LIMIT_HEADER = /^(x-ratelimit-|ratelimit|retry-after$)/i;

function rateLimitHeaders(headers) {
	const found = {};
	if (!headers || typeof headers.forEach !== 'function') return found;
	headers.forEach((value, name) => {
		if (RATE_LIMIT_HEADER.test(name)) found[name.toLowerCase()] = String(value).slice(0, 120);
	});
	return found;
}

function safeDetail(text, apiKey) {
	return FettleAi.safeProviderMessage(FettleAi.providerMessageFrom(text) || String(text || ''), apiKey).slice(0, 300);
}

// One POST with a JSON body, timed. Never throws: a failure to send comes
// back as status 0 with a safe detail.
async function postJson(url, apiKey, body, options) {
	const settings = options || {};
	const fetchImpl = settings.fetchImpl || globalThis.fetch;
	const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
	if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
	if (settings.origin) headers.Origin = settings.origin;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), settings.timeoutMs || 60000);
	const started = Date.now();
	try {
		const response = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
		const text = await response.text();
		let json = null;
		try { json = JSON.parse(text); } catch (error) { json = null; }
		return { status: response.status, headers: response.headers, json, text, ms: Date.now() - started };
	} catch (error) {
		return { status: 0, headers: null, json: null, text: '', ms: Date.now() - started, detail: FettleAi.safeProviderMessage(String((error && error.message) || error), apiKey) };
	} finally {
		clearTimeout(timer);
	}
}

// A 429 or a 5xx is tried again after the service's own Retry-After, or a
// short pause; anything else is final.
async function postWithRetry(url, apiKey, body, options) {
	const settings = options || {};
	const attempts = Number.isInteger(settings.attempts) ? settings.attempts : 4;
	const sleep = settings.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
	let reply = null;
	for (let attempt = 0; attempt < attempts; attempt += 1) {
		reply = await postJson(url, apiKey, body, settings);
		const retryable = reply.status === 0 || reply.status === 429 || reply.status >= 500;
		if (!retryable || attempt === attempts - 1) break;
		const said = reply.headers ? Number(reply.headers.get('retry-after')) : NaN;
		await sleep(Number.isFinite(said) && said >= 0 ? Math.min(said, 60) * 1000 : 1000 * (attempt + 1));
	}
	return reply;
}

function isInside(parent, target) {
	const relative = path.relative(parent, target);
	return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// Where local data may be read from or written to. Outside the repository
// is the owner's business; inside it, only a path git ignores, so a gold
// set or a response cache can never be staged by accident.
function localPathVerdict(target, root) {
	const repo = root || ROOT;
	const resolved = path.resolve(repo, target);
	if (!isInside(repo, resolved)) return 'outside';
	const relative = path.relative(repo, resolved) || '.';
	const result = spawnSync('git', ['check-ignore', '-q', relative], { cwd: repo });
	if (result.status === 0) return 'ignored';
	return 'not-ignored';
}

function requireLocalPath(target, label, root) {
	const verdict = localPathVerdict(target, root);
	if (verdict === 'not-ignored') {
		throw new Refusal(`${label} ${target} is inside the repository at a path git does not ignore. Use local/classifier/, which git ignores, or a folder outside the repository.`, 2);
	}
	return path.resolve(root || ROOT, target);
}

function sha256(text) {
	return crypto.createHash('sha256').update(text).digest('hex');
}

function dateStamp(now) {
	return (now || new Date()).toISOString().slice(0, 10);
}

// A dated record name that never overwrites an earlier run on the same day.
function recordPath(dir, prefix, now) {
	const stamp = dateStamp(now);
	let candidate = path.join(dir, `${prefix}-${stamp}.md`);
	for (let index = 2; fs.existsSync(candidate); index += 1) candidate = path.join(dir, `${prefix}-${stamp}-${index}.md`);
	return candidate;
}

// Fails closed: a record that carries the key is never written.
function writeRecord(file, text, apiKey) {
	if (apiKey && text.includes(apiKey)) throw new Refusal('The record would have carried the key, so it was not written.');
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text);
	return file;
}

module.exports = {
	ROOT,
	FettleAi,
	KEY_VARIABLE,
	DEFAULT_CLASSIFIER_MODEL,
	DEFAULT_RECORD_DIR,
	DEFAULT_LOCAL_DIR,
	QUESTION_ID,
	LINK_PURPOSE_OPTIONS,
	LINK_PURPOSE_QUESTION,
	GOLD_LABELS,
	PROBE_CANDIDATE,
	Refusal,
	refuseKeyArgument,
	parseFlags,
	checkedAddress,
	decisionsUrlFor,
	checkedClassifierModel,
	linkPurposeState,
	decisionRequest,
	validateDecision,
	rateLimitHeaders,
	safeDetail,
	postJson,
	postWithRetry,
	localPathVerdict,
	requireLocalPath,
	sha256,
	dateStamp,
	recordPath,
	writeRecord,
};
