// why-test: a prompt with no version or a shared id mislabels saved results,
// and a product version left behind in one file ships a release that
// contradicts itself.
//
// Holds two things to one answer each:
//   - every AI prompt has a whole-number version and an id of its own, the
//     Scanner's prompts and the example texts agree with the manifest, and
//     every prompt is version 1 in the first public release;
//   - the product version is the same in every file that states it.
// Each rule is also run against a broken copy, so a rule that stops
// noticing fails here.
//
// Run: node tests/js/smoke_release_consistency.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const readFile = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

// Prompt versions are counted from this release. A later one may raise them.
const FIRST_PUBLIC_RELEASE = '0.10.0';
const STYLE_FOLDER = 'docs/ai-styles';

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// ---- the prompts ---------------------------------------------------------------

// `scannerPrompts` are the ids the Scanner holds a prompt text for;
// `examples` are { where, feature, promptVersion } rows naming the prompt
// version each example text was written for.
function promptProblems({ features, retired, scannerPrompts, examples, suite }) {
	const problems = [];
	const versions = new Map();
	features.forEach(feature => {
		const id = feature.id || '(no id)';
		if (!feature.id) problems.push('a prompt has no id');
		if (versions.has(id)) problems.push(`${id}: two prompts share this id`);
		if (retired(id)) problems.push(`${id}: the id belongs to a retired feature`);
		if (!Number.isInteger(feature.promptVersion) || feature.promptVersion < 1) {
			problems.push(`${id}: no whole-number promptVersion of 1 or more`);
		} else if (suite === FIRST_PUBLIC_RELEASE && feature.promptVersion !== 1) {
			problems.push(`${id}: version ${feature.promptVersion}, but every prompt is version 1 in ${FIRST_PUBLIC_RELEASE}`);
		}
		versions.set(id, feature.promptVersion);
	});
	scannerPrompts.filter(id => !versions.has(id)).forEach(id => {
		problems.push(`${id}: the Scanner has a prompt the manifest does not declare, so it has no version`);
	});
	examples.filter(row => versions.get(row.feature) !== row.promptVersion).forEach(row => {
		problems.push(`${row.where}: written for ${row.feature} version ${row.promptVersion}, but the manifest says ${versions.get(row.feature)}`);
	});
	return problems;
}

// Every { feature, promptVersion } pair in a document, at any depth.
function versionedRows(where, value) {
	if (!value || typeof value !== 'object') return [];
	const own = !Array.isArray(value) && typeof value.feature === 'string' && 'promptVersion' in value
		? [{ where: `${where} ${value.id || ''}`.trim(), feature: value.feature, promptVersion: value.promptVersion }]
		: [];
	return own.concat(...Object.values(value).map(item => versionedRows(where, item)));
}

const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const Exemplars = require(path.join(ROOT, 'app', 'ai-exemplars.js'));
const ScannerAi = require(path.join(ROOT, 'extension', 'shared', 'ai-scanner.js'));

// The public tree leaves an organisation's own style documents out.
const styleFolder = path.join(ROOT, STYLE_FOLDER);
const styleFiles = fs.existsSync(styleFolder) ? fs.readdirSync(styleFolder).filter(name => name.endsWith('.json')) : [];
const prompts = {
	features: FettleAi.AI_FEATURES,
	retired: FettleAi.featureRetired,
	scannerPrompts: Object.keys(ScannerAi.PROMPTS),
	examples: versionedRows('app/ai-exemplars.js', Exemplars.EXEMPLARS)
		.concat(...styleFiles.map(name => versionedRows(`${STYLE_FOLDER}/${name}`, JSON.parse(readFile(`${STYLE_FOLDER}/${name}`))))),
	suite: JSON.parse(readFile('distribution/versions.json')).suite,
};
const foundPromptProblems = promptProblems(prompts);
check(`${prompts.features.length} prompts each have a version and an id of their own, and the ${prompts.examples.length} example texts agree`,
	prompts.features.length > 0 && prompts.scannerPrompts.length > 0 && prompts.examples.length > 0 && foundPromptProblems.length === 0,
	foundPromptProblems.join('\n    '));

const [first, ...rest] = prompts.features;
const withFirst = change => promptProblems({ ...prompts, features: [{ ...first, ...change }, ...rest], suite: FIRST_PUBLIC_RELEASE });
check('a prompt with no version is caught', withFirst({ promptVersion: undefined }).some(line => line.includes('no whole-number')));
check('two prompts with one id are caught', withFirst({ id: rest[0].id }).some(line => line.includes('share this id')));
check('a retired id used again is caught', withFirst({ id: 'pack-assist' }).some(line => line.includes('retired')));
check('a version other than 1 in the first public release is caught', withFirst({ promptVersion: 2 }).some(line => line.includes('every prompt is version 1')));
check('a later release may raise a prompt\'s version',
	promptProblems({ ...prompts, features: [...prompts.features, { id: 'example', promptVersion: 2 }], suite: '0.11.0' }).length === 0);
check('a Scanner prompt outside the manifest is caught',
	promptProblems({ ...prompts, scannerPrompts: ['example'] }).some(line => line.includes('does not declare')));
check('an example text written for another version is caught',
	promptProblems({ ...prompts, examples: [{ where: 'example', feature: first.id, promptVersion: 9 }] }).length === 1);

// The products refuse such a manifest too, rather than run with it.
function loadManifest(source) {
	const module = { exports: {} };
	new Function('module', 'exports', 'require', source)(module, module.exports, require);
	return module.exports;
}
const manifestSource = readFile('app/fettle-ai.js');
const throwsFor = source => { try { loadManifest(source); return false; } catch (error) { return true; } };
check('the manifest loads as written, and not with a version missing or an id repeated',
	!throwsFor(manifestSource)
	&& manifestSource.includes('promptVersion: 1,') && throwsFor(manifestSource.replace('promptVersion: 1,', ''))
	&& manifestSource.includes(`id: '${rest[0].id}'`) && throwsFor(manifestSource.replace(`id: '${rest[0].id}'`, `id: '${first.id}'`)));

// ---- the product version ---------------------------------------------------------

const firstMatch = (text, pattern) => (pattern.exec(text) || [])[1];
const headingVersion = (text, id) => {
	const found = firstMatch(text, new RegExp(`\\bid="${id}v(\\d+-\\d+-\\d+)"`));
	return found && found.replace(/-/g, '.');
};

// Every place that states the version of the release being shipped. The
// what's new pages and docs/RELEASES.md list releases newest first, so
// their first heading is the one that counts.
const VERSION_PLACES = [
	['distribution/versions.json', 'the suite', text => JSON.parse(text).suite],
	['distribution/versions.json', 'the Scanner', text => JSON.parse(text).products.scanner],
	['distribution/versions.json', 'the Workbench', text => JSON.parse(text).products.workbench],
	['distribution/versions.json', 'the Report Kit', text => JSON.parse(text).products['report-kit']],
	['extension/manifest.json', 'the Scanner', text => JSON.parse(text).version],
	['app/workbench-utils.js', 'the Workbench', text => firstMatch(text, /\bWORKBENCH_VERSION = '([^']+)'/)],
	['report-kit/report-kit-version.json', 'the Report Kit', text => JSON.parse(text).version],
	['distribution/releases.json', 'the newest release', text => JSON.parse(text).releases[0].suite],
	['distribution/releases.json', 'the newest Scanner', text => JSON.parse(text).releases[0].products.scanner.version],
	['distribution/releases.json', 'the newest Workbench', text => JSON.parse(text).releases[0].products.workbench.version],
	['distribution/releases.json', 'the newest Report Kit', text => JSON.parse(text).releases[0].products.reportKit.version],
	...['whats-new/index.html', 'extension/whats-new/index.html'].flatMap(page => [
		[page, 'the newest release', text => headingVersion(text, '')],
		[page, 'the newest Scanner', text => headingVersion(text, 'scanner-')],
		[page, 'the newest Workbench', text => headingVersion(text, 'workbench-')],
		[page, 'the newest Report Kit', text => headingVersion(text, 'report-kit-')],
	]),
	['docs/RELEASES.md', 'the newest release', text => firstMatch(text, /^## (\d+\.\d+\.\d+)\b/m)],
];

function versionProblems(read) {
	const stated = VERSION_PLACES.map(([file, name, find]) => ({ file, name, version: find(read(file)) }));
	const expected = stated[0].version;
	return stated.filter(row => !row.version || row.version !== expected)
		.map(row => `${row.file}: ${row.name} is ${row.version || 'not stated'}, but the suite in distribution/versions.json is ${expected}`);
}

const foundVersionProblems = versionProblems(readFile);
check(`the ${VERSION_PLACES.length} places that state the product version agree`, foundVersionProblems.length === 0, foundVersionProblems.join('\n    '));

const suite = prompts.suite;
const older = text => text.split(suite).join('0.0.1').split(suite.replace(/\./g, '-')).join('0-0-1');
[...new Set(VERSION_PLACES.map(([file]) => file))].forEach(file => {
	check(`a different version in ${file} is caught`,
		versionProblems(name => (name === file ? older(readFile(name)) : readFile(name))).length > 0);
});

console.log(failures ? `\nFAILED (${failures})` : '\nAll release consistency checks passed');
process.exit(failures ? 1 : 0);
