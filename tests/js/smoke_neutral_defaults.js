'use strict';

// why-test: bug – shipped examples can make a neutral audit assume an education setting.
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const trackedFiles = (...pathspecs) => execFileSync('git', ['ls-files', '-z', '--', ...pathspecs],
	{ cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const files = trackedFiles(
	':(top,glob)*.js', 'app/', 'index.html', 'accessibility/', 'ai/', 'pages/', 'privacy/', 'support/',
	'whats-new/', 'extension/background/', 'extension/content/', 'extension/shared/',
	'extension/sidepanel/', 'extension/whats-new/', 'extension/manifest.json', 'schemas/',
	'report-kit/', 'docs/profiles/', 'docs/question-packs/', 'extension/tutorial/', 'practice/',
).filter(file => /\.(?:js|html|json|py)$/.test(file));
const testFiles = trackedFiles('tests/', 'extension/tests/', ':(exclude)tests/private/**');

// Text defaults also reach prompts, file validators and help pages outside any one flow.
const sector = /\b(?:universit(?:y|ies)|students?|courses?|campus(?:es)?|lecturers?|facult(?:y|ies)|educat(?:ion(?:al)?|ors?)|academ(?:ic[s]?|y|ies)|schools?|colleges?|teachers?|pupils?|admissions|(?:under|post)graduates?)\b/i;
const educationAddress = /\b[a-z0-9-]+\\?\.ac\\?\.[a-z]{2,}\b/i;
const exceptions = {
	// These words recognise user input or strip source-template identifiers.
	'app/report-draft.js': [/\buniversity college school\b/g],
	'app/workbench-redaction.js': [/\bUniversity\|College\|Academy\|School\b/g, /'school', 'college', 'university'/g, /'academy'/g, /'admissions'/g],
	'extension/shared/input-purpose.js': [/\|student\|/g],
	'report-kit/make_neutral_template.py': [/\(\?:university\|public access pc\|software centre\)/g],
};

const failures = [];
function checkFiles(paths, matches) {
	for (const file of paths) {
		let source = readFileSync(path.join(root, file), 'utf8');
		for (const exception of exceptions[file] || []) source = source.replace(exception, '');
		source.split('\n').forEach((line, index) => {
			if (matches(line)) failures.push(`${file}:${index + 1}: ${line.trim()}`);
		});
	}
}
checkFiles(files, line => sector.test(line) || educationAddress.test(line));
checkFiles(testFiles, line => educationAddress.test(line));

if (failures.length) {
	console.error(failures.join('\n'));
	process.exit(1);
}
console.log(`Neutral defaults checked in ${files.length} source files and ${testFiles.length} test files.`);
process.exit(0);
