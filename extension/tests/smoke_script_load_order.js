/* Focused smoke for the Scanner's two script lists.

   why-test: bug – a shared module the worker or the panel loads takes another
   module as a factory dependency, and when that module is missing from the
   list, or comes after it, the factory receives undefined and the feature
   built on it quietly loses data instead of failing.

   Each shared module declares what it needs in its browser branch, as
   `root.Name` arguments to its factory, and what it provides, as the
   `root.Name =` assignment. This smoke reads both from every file the
   worker's importScripts list and the panel's script tags load, and checks
   that each need is provided by a file loaded earlier in the same list. A
   need written `root.A || root.B` is met by either. A module the panel
   leaves out on purpose is named below with the work that needs it, which
   runs in the worker; the module that takes it checks for its absence.

   Run: node extension/tests/smoke_script_load_order.js */
'use strict';

const fs = require('fs');
const path = require('path');
const { stripJsComments, stripHtmlComments } = require('../../tests/js/helpers/source-text.js');

const EXTENSION = path.join(__dirname, '..');

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

// The worker's list: the quoted paths inside its importScripts call, which
// are absolute from the extension root.
function workerList() {
	const worker = stripJsComments(fs.readFileSync(path.join(EXTENSION, 'background', 'service-worker.js'), 'utf8'));
	const start = worker.indexOf('importScripts(');
	const call = start === -1 ? '' : worker.slice(start, worker.indexOf(');', start));
	return Array.from(call.matchAll(/'([^'\n]+\.js)'/g), match => match[1].replace(/^\//, ''));
}

// The panel's list: its script tags, which are relative to the panel page.
function panelList() {
	const html = stripHtmlComments(fs.readFileSync(path.join(EXTENSION, 'sidepanel', 'sidepanel.html'), 'utf8'));
	return Array.from(html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g), match => path.posix.join('sidepanel', match[1]));
}

// The module wrapper's opening, from its signature to the call that passes
// the global object in: the only place a module names what it needs from,
// and gives to, the global scope.
function wrapperOf(file) {
	const source = stripJsComments(fs.readFileSync(path.join(EXTENSION, file), 'utf8'));
	const start = source.search(/\(function\s*\(\s*root\s*,\s*factory\s*\)\s*\{/);
	if (start === -1) return '';
	const end = source.indexOf('}(typeof globalThis', start);
	return end === -1 ? '' : source.slice(start, end);
}

function provides(wrapper) {
	return Array.from(wrapper.matchAll(/\broot\.(\w+)\s*=(?!=)/g), match => match[1]);
}

// Each need as its list of alternatives.
function needs(wrapper) {
	return Array.from(wrapper.matchAll(/\broot\.\w+(?:\s*\|\|\s*root\.\w+)*(?!\w)(?!\s*=[^=])/g), match => match[0])
		.map(group => Array.from(group.matchAll(/root\.(\w+)/g), part => part[1]));
}

// Dependencies a list leaves out on purpose.
const LEFT_OUT = {
	worker: [],
	panel: [
		// The language narrowing, which runs in the worker.
		'FettleFranc',
		// The example texts for the report-text drafts, which the worker builds.
		'FettleAiExemplars',
	],
};

// Every need a list leaves unmet: a missing provider, or one loaded later.
function unmetNeeds(list, leftOut = []) {
	const providedAt = new Map();
	list.forEach((file, index) => provides(wrapperOf(file)).forEach(name => {
		if (!providedAt.has(name)) providedAt.set(name, index);
	}));
	const problems = [];
	list.forEach((file, index) => {
		needs(wrapperOf(file)).forEach(alternatives => {
			const met = alternatives.some(name => providedAt.has(name) && providedAt.get(name) < index);
			const omitted = alternatives.every(name => leftOut.includes(name) && !providedAt.has(name));
			if (met || omitted) return;
			const later = alternatives.filter(name => providedAt.has(name)).map(name => list[providedAt.get(name)]);
			problems.push(`${file} needs ${alternatives.join(' or ')}${later.length ? `, loaded after it by ${later.join(', ')}` : ', which nothing in the list provides'}`);
		});
	});
	return problems;
}

[['worker', workerList()], ['panel', panelList()]].forEach(([name, list]) => {
	check(`the ${name} list is read`, list.length > 10, `${list.length} files`);
	const missing = list.filter(file => !fs.existsSync(path.join(EXTENSION, file)));
	check(`every file the ${name} loads exists`, missing.length === 0, missing.join(', '));
	const modules = list.filter(file => wrapperOf(file));
	check(`the ${name}'s shared modules are recognised`, modules.length > 10, `${modules.length} modules`);
	const problems = unmetNeeds(list.filter(file => fs.existsSync(path.join(EXTENSION, file))), LEFT_OUT[name]);
	check(`every module the ${name} loads finds its dependencies loaded before it`, problems.length === 0, problems.join(' | '));
});

// The reader must see a real dependency, or the checks above prove nothing.
check('a factory dependency is read from a module wrapper',
	needs(wrapperOf('shared/ai-page-context.js')).some(alternatives => alternatives.includes('ScannerCheckDetect')));
check('a dependency with a fallback is read as alternatives',
	needs(wrapperOf('shared/workbench-question-pack.js')).some(alternatives => alternatives.length === 2));
check('a list missing a provider is reported',
	unmetNeeds(['shared/dom-identity.js', 'shared/ai-page-context.js']).some(problem => /ScannerCheckDetect/.test(problem)));

if (failures) {
	console.error(`\n${failures} script load-order check(s) failed.`);
	process.exit(1);
}
console.log('\nAll script load-order checks passed.');
process.exit(0);
