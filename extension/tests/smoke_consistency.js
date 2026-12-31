/* Smoke test for the cross-sample consistency module:
   analyseConsistency over fixture page snapshots — duplicate
   and empty titles (2.4.2), differing primary navigation (3.2.3),
   same-destination links named differently (3.2.4), missing and moved
   help links (3.2.6) — plus the flag→preset mapping and the consistency
   presets building ordinary Scanner-shape findings.
   Run: node extension/tests/smoke_consistency.js */
'use strict';

const path = require('path');
const ScannerConsistency = require(path.join(__dirname, '..', 'shared', 'consistency.js'));
const ScannerHelpers = require(path.join(__dirname, '..', 'shared', 'helpers.js'));

let failures = 0;
function check(label, cond) {
	if (cond) { console.log(`PASS: ${label}`); }
	else { console.error(`FAIL: ${label}`); failures++; }
}

function page(url, title, record) {
	return { url, title, consistency: Object.assign({ title, navs: [], helpLinks: [], links: [] }, record) };
}

// ---- Not enough pages ----

check('one recorded page yields no flags',
	ScannerConsistency.analyseConsistency({ a: page('https://example.com/a', 'Alpha', {}) }).flags.length === 0);
check('pages without snapshots are ignored',
	ScannerConsistency.analyseConsistency({ a: { url: 'https://example.com/a', title: 'Alpha' } }).pageCount === 0);

// ---- 2.4.2 titles ----

{
	const analysis = ScannerConsistency.analyseConsistency({
		a: page('https://example.com/a', 'Home', { title: 'Organisation' }),
		b: page('https://example.com/b', 'Services', { title: 'Organisation' }),
		c: page('https://example.com/c', 'Library', { title: '' }),
		d: page('https://example.com/d', 'Contact', { title: 'Contact us' }),
	});
	const dup = analysis.flags.find(f => f.type === 'duplicate-title');
	check('duplicate titles are flagged with the shared title and pages',
		dup && dup.wcag === '2.4.2' && /Organisation/.test(dup.message) && dup.pages.length === 2);
	const empty = analysis.flags.find(f => f.type === 'empty-title');
	check('empty titles are flagged', empty && empty.pages.includes('https://example.com/c'));
	check('the unique title is not flagged', !analysis.flags.some(f => /Contact us/.test(f.message)));
}

// ---- 3.2.3 navigation ----

{
	const nav = ['Home', 'Services', 'Library'];
	const analysis = ScannerConsistency.analyseConsistency({
		a: page('https://example.com/a', 'Alpha', { navs: [nav] }),
		b: page('https://example.com/b', 'Beta', { navs: [nav] }),
		c: page('https://example.com/c', 'Gamma', { navs: [['Services', 'Home', 'Library']] }),
	});
	const navFlag = analysis.flags.find(f => f.type === 'nav-differs');
	check('a reordered primary navigation is flagged against the majority',
		navFlag && navFlag.wcag === '3.2.3' && navFlag.pages.length === 1 && navFlag.pages[0] === 'https://example.com/c');
	check('the flag shows both sequences for comparison',
		navFlag.details.some(d => /Services.*Home.*Library/.test(d)) && navFlag.details.some(d => /Home.*Services.*Library/.test(d)));
	const same = ScannerConsistency.analyseConsistency({
		a: page('https://example.com/a', 'Alpha', { navs: [nav] }),
		b: page('https://example.com/b', 'Beta', { navs: [nav] }),
	});
	check('identical navigation yields no 3.2.3 flag', !same.flags.some(f => f.type === 'nav-differs'));
}

// ---- 3.2.4 identification ----

{
	const analysis = ScannerConsistency.analyseConsistency({
		a: page('https://example.com/a', 'Alpha', { links: [{ href: 'https://example.com/search', text: 'Search' }] }),
		b: page('https://example.com/b', 'Beta', { links: [{ href: 'https://example.com/search', text: 'Find services' }] }),
	});
	const ident = analysis.flags.find(f => f.type === 'inconsistent-identification');
	check('one destination named differently across pages is flagged',
		ident && ident.wcag === '3.2.4' && /Search/.test(ident.message) && /Find services/.test(ident.message));
	check('consistent naming yields no 3.2.4 flag',
		!ScannerConsistency.analyseConsistency({
			a: page('https://example.com/a', 'Alpha', { links: [{ href: 'https://example.com/search', text: 'Search' }] }),
			b: page('https://example.com/b', 'Beta', { links: [{ href: 'https://example.com/search', text: 'Search' }] }),
		}).flags.some(f => f.type === 'inconsistent-identification'));
}

// ---- 3.2.6 help ----

{
	const help = [{ text: 'Contact us', href: 'https://example.com/contact', region: 'footer' }];
	const analysis = ScannerConsistency.analyseConsistency({
		a: page('https://example.com/a', 'Alpha', { helpLinks: help }),
		b: page('https://example.com/b', 'Beta', { helpLinks: help }),
		c: page('https://example.com/c', 'Gamma', {}),
	});
	const missing = analysis.flags.find(f => f.type === 'help-missing');
	check('a page missing the help link most pages have is flagged',
		missing && missing.wcag === '3.2.6' && missing.pages[0] === 'https://example.com/c');
	const moved = ScannerConsistency.analyseConsistency({
		a: page('https://example.com/a', 'Alpha', { helpLinks: help }),
		b: page('https://example.com/b', 'Beta', { helpLinks: help }),
		c: page('https://example.com/c', 'Gamma', { helpLinks: [{ text: 'Contact us', href: 'https://example.com/contact', region: 'header' }] }),
	});
	check('a help link that moves region is flagged',
		moved.flags.some(f => f.type === 'help-placement' && /header/.test(f.message)));
	check('one page with help and one without does not flag (no majority to compare)',
		!ScannerConsistency.analyseConsistency({
			a: page('https://example.com/a', 'Alpha', { helpLinks: help }),
			c: page('https://example.com/c', 'Gamma', {}),
		}).flags.some(f => f.type === 'help-missing'));
}

// ---- Flag → preset mapping and finding shape ----

check('every consistency flag type maps to a consistency preset',
	['duplicate-title', 'empty-title', 'nav-differs', 'inconsistent-identification', 'help-missing', 'help-placement']
		.every(t => !!ScannerHelpers.presetForConsistencyFlag(t)));
check('an unknown consistency flag maps to null', ScannerHelpers.presetForConsistencyFlag('nope') === null);
check('the consistency helper exists but stays out of the Manual test helpers order',
	!!ScannerHelpers.helperById('consistency') && !ScannerHelpers.HELPER_ORDER.includes('consistency'));
check('the consistency helper evidences the 3.2.6 checklist question',
	ScannerHelpers.helperById('consistency').questions.includes('q-p5-help-section'));

const finding = ScannerHelpers.buildHelperFinding({
	helperId: 'consistency',
	presetId: 'inconsistent-navigation',
	description: 'The main navigation differs on the Library page.',
	pageUrl: 'https://example.com/library',
	pageTitle: 'Library',
});
check('a consistency finding is an ordinary helper-shape violation',
	finding.status === 'violation' && finding.source === 'helper' && finding.ruleId === 'helper-inconsistent-navigation');
check('the navigation preset carries 3.2.3', finding.wcagCriteria.length === 1 && finding.wcagCriteria[0].wcag === '3.2.3');
check('each consistency preset resolves its criterion',
	[['duplicate-titles', '2.4.2'], ['inconsistent-identification', '3.2.4'], ['inconsistent-help', '3.2.6']]
		.every(([id, code]) => ScannerHelpers.buildHelperFinding({ helperId: 'consistency', presetId: id, pageUrl: 'https://example.com/' }).wcagCriteria[0].wcag === code));

// ---- Collector shape (Node-safe check via a minimal fake document) ----

{
	// A tiny structural fake — enough to prove the collector's caps and
	// output shape without a DOM library.
	const fakeDoc = {
		title: '  Padded   title  ',
		querySelectorAll: selector => {
			if (selector.indexOf('nav') === 0) return [];
			return []; // no links either
		},
	};
	const record = ScannerConsistency.collectConsistencyRecord(fakeDoc);
	check('the collector returns the snapshot shape with a normalised title',
		record.title === 'Padded title' && Array.isArray(record.navs) && Array.isArray(record.helpLinks) && Array.isArray(record.links));
}

console.log(failures ? `\n${failures} consistency smoke check(s) FAILED` : '\nAll consistency smoke checks passed');
process.exit(failures ? 1 : 0);
