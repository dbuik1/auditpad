// why-test: security – redaction that lets a listed term or an unlisted name through puts a client's identifying details into text that leaves the person's computer.
//
// Run: node tests/js/smoke_workbench_redaction.js
//
// On the invented UK corpus in tests/fixtures/redaction-uk-corpus.json, with
// the thresholds fixed before the first measurement was taken:
// - no listed term, address, email address or telephone number survives;
// - more than 0.85 of the occurrences of names not on the list are replaced;
// - at least 0.90 of the name step's replacements are names;
// - every postcode is replaced.
// Also: the term list is seeded from the profile and the audit without
// changing either, one mapping numbers people across documents, the pattern
// step alone leaves unlisted names alone, and the module holds no route by
// which the mapping could leave the page.
'use strict';

const fs = require('fs');
const path = require('path');
const { stripJsComments } = require('./helpers/source-text');

const ROOT = path.join(__dirname, '..', '..');
const Redaction = require(path.join(ROOT, 'app', 'workbench-redaction.js'));
const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'redaction-uk-corpus.json'), 'utf8'));

const RECALL_THRESHOLD = 0.85;
const PRECISION_THRESHOLD = 0.90;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log('  OK ' + label);
	} else {
		console.error('  FAIL ' + label + (detail ? `\n       ${detail}` : ''));
		failures++;
	}
}

const escapeRegExp = value => value.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
const wholeWord = word => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(word)}(?![\\p{L}\\p{N}_])`, 'gu');
const occurrences = (text, word) => (text.match(wholeWord(word)) || []).length;
// The words of a name that identify: initials such as "P." are left out.
const nameTokens = name => name.split(/\s+/).filter(word => word.replace(/\.$/, '').length >= 2);
const TITLE_WORDS = new Set(['Mr', 'Mrs', 'Ms', 'Miss', 'Mx', 'Dr', 'Prof', 'Professor', 'Councillor', 'Cllr']);

console.log('Corpus');
let nameWords = 0;
let surviving = 0;
let truePositives = 0;
const falsePositives = [];
const missed = [];
const survivorReport = [];
const listedLeaks = [];
const postcodeLeaks = [];
const keptLost = [];

corpus.documents.forEach(doc => {
	const profileBefore = JSON.stringify(doc.profile);
	const auditBefore = JSON.stringify(doc.audit);
	const result = Redaction.redactText(doc.text, { profile: doc.profile, audit: doc.audit });
	check(`${doc.id}: the profile and the audit are read, not changed`,
		JSON.stringify(doc.profile) === profileBefore && JSON.stringify(doc.audit) === auditBefore);

	if (result.survivors.length) survivorReport.push(`${doc.id}: ${JSON.stringify(result.survivors)}`);
	// Independent of the module's own survivor check: each listed term,
	// spaces folded, searched for without regard to case.
	const folded = result.text.replace(/\s+/g, ' ').toLowerCase();
	Redaction.seedTerms({ profile: doc.profile, audit: doc.audit }).forEach(({ term }) => {
		const needle = term.replace(/\s+/g, ' ').toLowerCase();
		if (needle.length >= 6 ? folded.includes(needle) : wholeWord(needle).test(folded)) listedLeaks.push(`${doc.id}: ${term}`);
	});
	doc.postcodes.forEach(code => { if (result.text.includes(code)) postcodeLeaks.push(`${doc.id}: ${code}`); });
	doc.keep.forEach(phrase => { if (!result.text.includes(phrase)) keptLost.push(`${doc.id}: ${phrase}`); });

	const gold = new Set();
	doc.unlistedNames.forEach(name => nameTokens(name).forEach(word => gold.add(word)));
	Redaction.seedTerms({ profile: doc.profile, audit: doc.audit })
		.filter(item => item.category === 'person')
		.forEach(item => nameTokens(item.term).forEach(word => gold.add(word)));
	doc.unlistedNames.forEach(name => nameTokens(name).forEach(word => {
		const before = occurrences(doc.text, word);
		const after = occurrences(result.text, word);
		nameWords += before;
		surviving += after;
		if (after) missed.push(`${doc.id}: ${word}`);
	}));
	result.registry.entries
		.filter(entry => entry.source === 'model' && entry.category === 'person')
		.forEach(entry => {
			const words = nameTokens(entry.original).filter(word => !TITLE_WORDS.has(word.replace(/\.$/, '')));
			if (words.length && words.every(word => gold.has(word))) truePositives++;
			else falsePositives.push(`${doc.id}: ${entry.original}`);
		});
});

const recall = 1 - surviving / nameWords;
const named = truePositives + falsePositives.length;
const precision = named ? truePositives / named : 0;
console.log(`  recall for names not on the list: ${recall.toFixed(3)} (${nameWords - surviving} of ${nameWords} name words replaced)`);
console.log(`  precision of the name step: ${precision.toFixed(3)} (${truePositives} of ${named} replacements)`);
if (missed.length) console.log(`  name words left: ${missed.join(', ')}`);
if (keptLost.length) console.log(`  phrases replaced that could have stayed: ${keptLost.join(', ')}`);

check('the corpus holds the 109 name words the plan counts', nameWords === 109, String(nameWords));
check('the survivor check finds nothing in any redacted document', survivorReport.length === 0, survivorReport.join('\n       '));
check('no listed term survives', listedLeaks.length === 0, listedLeaks.join(', '));
check('every postcode is replaced', postcodeLeaks.length === 0, postcodeLeaks.join(', '));
check(`recall for names not on the list exceeds ${RECALL_THRESHOLD}`, recall > RECALL_THRESHOLD, recall.toFixed(3));
check(`precision of the name step is at least ${PRECISION_THRESHOLD}`, precision >= PRECISION_THRESHOLD,
	`${precision.toFixed(3)}: ${falsePositives.join(', ')}`);

console.log('Seeding');
const audit = {
	projectDetails: {
		'project-title': 'MyBrindle',
		'project-url': 'https://www.brindlecombe.example.test/apply',
		evaluationCommissioner: 'Brindlecombe Housing Group',
		'tester-name': 'Tessa Marlow',
		'tester-department': 'Audit Unit',
		secondTesterName: 'Ines Okoro',
		contacts: [{ name: 'Priya Nair', email: 'priya.nair@example.test', phone: '01632 960123', other: '1 Quay Row, Brindlecombe FX1 2AB' }],
	},
	statement: { organisationName: 'Brindlecombe Housing', siteName: 'MyBrindle' },
	samplePages: [{ name: 'Home', url: 'https://www.brindlecombe.example.test/' }],
};
const profile = { values: { statementOrganisationName: 'Brindlecombe Housing Group', statementEmail: 'help@example.test', statementPhone: '01632 960456', statementTestedBy: 'Audit Unit' } };
const seeded = Redaction.seedTerms({ profile, audit });
const byTerm = Object.fromEntries(seeded.map(item => [item.term, item.category]));
check('people, organisations, the service, contacts and addresses are seeded with their categories',
	byTerm['Tessa Marlow'] === 'person' && byTerm['Ines Okoro'] === 'person' && byTerm['Priya Nair'] === 'person'
	&& byTerm['Brindlecombe Housing Group'] === 'organisation' && byTerm['Brindlecombe Housing'] === 'organisation'
	&& byTerm['Audit Unit'] === 'organisation' && byTerm.MyBrindle === 'service'
	&& byTerm['priya.nair@example.test'] === 'email' && byTerm['01632 960123'] === 'phone' && byTerm['01632 960456'] === 'phone'
	&& byTerm['help@example.test'] === 'email' && byTerm['1 Quay Row, Brindlecombe FX1 2AB'] === 'detail'
	&& byTerm['https://www.brindlecombe.example.test/apply'] === 'url' && byTerm['brindlecombe.example.test'] === 'url',
	JSON.stringify(seeded));
check('a term the profile and the audit both name is listed once',
	seeded.filter(item => item.term === 'Brindlecombe Housing Group' || item.term === 'Audit Unit' || item.term === 'MyBrindle').length === 3);
check('the seeded list writes out as terms-file lines that read back the same',
	JSON.stringify(Redaction.parseTerms(Redaction.termsText(seeded)).terms) === JSON.stringify(seeded));

console.log('One job, one mapping');
const job = Redaction.redactDocuments([
	'Tessa Marlow met Dr Ama Owusu.',
	'Later Ama Owusu wrote to Tessa Marlow and Ms Owusu replied.',
], { audit });
check('a person keeps one placeholder across documents',
	job.texts[0] === '[Person 1] met Dr [Person 2].' && job.texts[1] === 'Later [Person 2] wrote to [Person 1] and Ms [Person 2] replied.',
	JSON.stringify(job.texts));
const mapping = Redaction.mapDocument(job.registry);
check('the mapping is the Python tool\'s format', mapping.format === 'fettle-redaction-map' && mapping.version === 1
	&& mapping.entries.every(entry => Object.keys(entry).join() === 'original,category,placeholder,source'));
check('a mapping carried into a new job keeps its numbers',
	Redaction.redactText('Ama Owusu again.', { entries: Redaction.readMap(mapping) }).text === '[Person 2] again.');
const patternOnly = Redaction.redactText('Ama Owusu called 01632 960789.', { names: false });
check('the pattern step alone leaves unlisted names as written',
	patternOnly.text === 'Ama Owusu called [Phone].', patternOnly.text);
const kept = Redaction.redactText('Ama Owusu chaired; Ama Owusu signed.', { keeps: ['Ama Owusu'] });
check('a name on the keep list stays as written', kept.text === 'Ama Owusu chaired; Ama Owusu signed.', kept.text);

console.log('The mapping stays on this computer');
// Absence of a route cannot be observed by running the module, so its
// source is read: no network, storage, messaging or download interface is
// named anywhere in its code. tests/js/smoke_workbench_redaction_page.js
// runs it in the page and observes that nothing is requested or stored.
const code = stripJsComments(fs.readFileSync(path.join(ROOT, 'app', 'workbench-redaction.js'), 'utf8'));
const routes = ['fetch', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'localStorage', 'sessionStorage',
	'indexedDB', 'caches', 'postMessage', 'BroadcastChannel', 'createObjectURL', 'Blob', 'download', 'chrome', 'document', 'window', 'navigator', 'import('];
const routesNamed = routes.filter(name => new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`).test(code));
check('the module names no network, storage, messaging or download interface', routesNamed.length === 0, routesNamed.join(', '));

console.log('Role-like contact names');
{
	const roleAudit = {
		projectDetails: {
			'project-title': 'Harbour Portal',
			'tester-name': 'Tessa Marlow',
			secondTesterName: 'Minor',
			contacts: [
				{ name: 'Accessibility Contact', email: 'access@example.org' },
				{ name: 'Disability Officer', phone: '01632 960123' },
				{ name: 'Priya Nair' },
				{ name: 'J. Smith' },
				{ name: 'Dr Ama Owusu' },
			],
		},
	};
	const seeded = Redaction.seedTerms({ audit: roleAudit });
	const categoryOf = term => (seeded.find(item => item.term === term) || {}).category;
	check('role-like contact names seed as detail',
		categoryOf('Accessibility Contact') === 'detail' && categoryOf('Disability Officer') === 'detail');
	check('real names and Minor still seed as person',
		categoryOf('Tessa Marlow') === 'person' && categoryOf('Minor') === 'person'
			&& categoryOf('Priya Nair') === 'person' && categoryOf('J. Smith') === 'person'
			&& categoryOf('Dr Ama Owusu') === 'person');
	check('role-like contact names produce no standalone person nameParts',
		Redaction.nameParts('Accessibility Contact').length === 0
			&& Redaction.nameParts('Disability Officer').length === 0);
	const redacted = Redaction.redactText(
		'Contact Accessibility Contact about web accessibility. Disability Officer met Priya Nair.',
		{ audit: roleAudit },
	);
	check('role-like contact is redacted whole without touching ordinary accessibility text',
		!redacted.text.includes('Accessibility Contact')
			&& !redacted.text.includes('Disability Officer')
			&& redacted.text.includes('web accessibility'));
}

if (failures) {
	console.error(`\n${failures} redaction check(s) failed.`);
	process.exit(1);
}

console.log('\nRedaction checks passed.');
process.exit(0);
