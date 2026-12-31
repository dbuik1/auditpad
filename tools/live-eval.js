/* Auditpad – what the live AI evaluations share: the key, the command line, the
   service address and the report file.

   The key is read from FETTLE_AI_KEY alone – never from the command line –
   and is never printed, logged or written. Plain http is refused unless the
   address is this machine's own. A report is written under local/, which git
   ignores. Used by eval_template_mapping.js and eval_report_setup.js. */
'use strict';

const fs = require('fs');
const path = require('path');

const FettleAi = require('../app/fettle-ai.js');

const KEY_VARIABLE = 'FETTLE_AI_KEY';

class Refusal extends Error {
	constructor(message, code) {
		super(message);
		this.exitCode = code || 1;
	}
}

const usageOf = (tool, choose) => `Usage: node tools/${tool} --base-url <address> --model <name> [--${choose} <id>] [--out local/eval/<name>.json]\n`
	+ `Set ${KEY_VARIABLE} to the service key. Without it the evaluation is skipped.`;

/* { baseUrl, model, only, out } from the command line. `choose` is the flag
   that names one case or set, and `more` maps a tool's own flags to names. */
function parseArgs(argv, { usage, choose, more }) {
	if (argv.some(argument => /^--?(key|api-?key|token|secret)(=|$)/i.test(argument))) {
		throw new Refusal(`This command does not take the key on the command line. Set ${KEY_VARIABLE} instead.`, 2);
	}
	const options = { baseUrl: '', model: '', only: '', out: '' };
	const names = Object.assign({ '--base-url': 'baseUrl', '--model': 'model', [`--${choose}`]: 'only', '--out': 'out' }, more);
	for (let index = 0; index < argv.length; index += 1) {
		const [flag, inline] = argv[index].split(/=(.*)/s);
		const name = names[flag];
		if (!name) throw new Refusal(usage, 2);
		const value = inline !== undefined ? inline : argv[index += 1];
		if (value === undefined || value === '') throw new Refusal(usage, 2);
		options[name] = value;
	}
	return options;
}

function insideLocal(root, target) {
	const relative = path.relative(path.resolve(root, 'local'), path.resolve(root, target));
	return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/* The client for a parsed command line. `settings` may carry a test's own
   `fetch` and `sleep`, and `more` adds to what the client is made with. */
function clientFor(options, apiKey, root, usage, settings, more) {
	if (!options.baseUrl || !options.model) throw new Refusal(usage, 2);
	const verdict = FettleAi.modelListAddress(options.baseUrl);
	if (verdict === 'insecure') throw new Refusal('Plain http is accepted only for a service on this machine. Use an https address.');
	if (verdict !== 'ok') throw new Refusal('--base-url is not a web address. Give the service address, such as https://ai.example.test/v1.');
	if (options.out && !insideLocal(root, options.out)) throw new Refusal('--out must name a file under local/, which git ignores.');
	return FettleAi.createClient(Object.assign({
		baseUrl: options.baseUrl,
		apiKey,
		model: options.model,
		fetchImpl: settings.fetch,
		sleep: settings.sleep,
	}, more));
}

function writeReport(root, options, feature, report) {
	if (!options.out) return;
	const target = path.resolve(root, options.out);
	fs.mkdirSync(path.dirname(target), { recursive: true });
	fs.writeFileSync(target, `${JSON.stringify(Object.assign({
		format: report.format,
		version: report.version,
		feature,
		promptVersion: FettleAi.featureById(feature).promptVersion,
		model: options.model,
		service: FettleAi.hostOf(options.baseUrl),
	}, { summary: report.summary, results: report.results }), null, 2)}\n`);
}

/* Runs `main` as a command: its code is the exit code, and a refusal is
   printed without a stack. */
function runAsCommand(main) {
	main(process.argv.slice(2)).then(code => process.exit(code), error => {
		console.error(error instanceof Refusal ? error.message : `The evaluation stopped: ${error && error.message}`);
		process.exit(error instanceof Refusal ? error.exitCode : 1);
	});
}

module.exports = { KEY_VARIABLE, Refusal, usageOf, parseArgs, clientFor, writeReport, runAsCommand };
