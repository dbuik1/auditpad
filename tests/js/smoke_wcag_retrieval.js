// Focused smoke for workbench-wcag-retrieval.js: which bundled WCAG passages
// travel with one check, and whether a quote is in the passage it names.
//
// The choice is made on the machine and has to be the same every time: the
// mapped criteria's normative text first, then their key sections in turn,
// then a keyword search for a few passages from criteria the check does not
// map, all inside a character budget. Most of this runs over a small
// invented snapshot, so each rule is checked against text whose ranking is
// plain to read; the last part runs the same rules over the bundled sources.
// The loader is driven against a stand-in page: the snapshot is asked for
// with one script element, on demand, and a failed load can be tried again.
//
// Run: node tests/js/smoke_wcag_retrieval.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const MODULE_PATH = path.join(ROOT, 'app', 'workbench-wcag-retrieval.js');
const Retrieval = require(MODULE_PATH);

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('WCAG sources retrieval');

// ---- an invented snapshot ---------------------------------------------------
const passage = (id, criterion, section, kind, text, extra = {}) => Object.assign({ id, criterion, section, kind, text, url: `https://example.org/${id}` }, extra);
const filler = (word, count) => Array.from({ length: count }, () => word).join(' ');
const SNAPSHOT = {
	format: Retrieval.SNAPSHOT_FORMAT,
	version: Retrieval.SNAPSHOT_VERSION,
	criteria: {
		'1.1.1': { title: 'Lamps', level: 'A', slug: 'lamps', related: ['3.3.3'] },
		'1.4.3': { title: 'Brightness', level: 'AA', slug: 'brightness', related: [] },
		'2.2.2': { title: 'Handles', level: 'A', slug: 'handles', related: [] },
		'3.3.3': { title: 'Crates', level: 'AA', slug: 'crates', related: [] },
	},
	passages: [
		passage('wcag22/1.1.1/sc', '1.1.1', 'sc', 'normative', 'Every widget shows a green lamp.'),
		passage('wcag22/1.1.1/note/1', '1.1.1', 'note', 'informative', 'A blinking lamp counts.'),
		passage('wcag22/1.4.3/sc', '1.4.3', 'sc', 'normative', 'The lamp is twice as bright as the casing.'),
		passage('wcag22/2.2.2/sc', '2.2.2', 'sc', 'normative', 'Every handle turns clockwise.'),
		passage('wcag22/3.3.3/sc', '3.3.3', 'sc', 'normative', 'Every crate has a lid.'),
		passage('wcag22/dfn/widget', '', 'definition', 'normative', 'widget\na made-up part with a casing', { usedBy: ['1.1.1', '1.4.3'] }),
		passage('wcag22/dfn/crate', '', 'definition', 'normative', 'crate\na closed box for spare handle stock', { usedBy: ['3.3.3'] }),
		passage('understanding/1.1.1/brief', '1.1.1', 'brief', 'informative', 'Goal\nWidgets can be told apart.'),
		passage('understanding/1.1.1/intent/1', '1.1.1', 'intent', 'informative', 'Lamps mark each widget for sorting.'),
		passage('understanding/1.1.1/intent/2', '1.1.1', 'intent', 'informative', 'A widget on the workshop bench is being repaired and needs no lamp while the bench is in use.'),
		passage('understanding/1.1.1/failures/1', '1.1.1', 'failures', 'informative', 'Z1: Failure due to painting the casing.'),
		passage('understanding/1.1.1/examples/1', '1.1.1', 'examples', 'informative', 'A widget on a shelf has a lamp.'),
		passage('understanding/1.1.1/sufficient-techniques/1', '1.1.1', 'sufficient-techniques', 'informative', 'X1: Fitting a lamp.'),
		passage('understanding/1.4.3/brief', '1.4.3', 'brief', 'informative', 'Goal\nLamps can be seen.'),
		passage('understanding/1.4.3/intent/1', '1.4.3', 'intent', 'informative', 'Bright lamps help in a dim room.'),
		passage('understanding/2.2.2/intent/1', '2.2.2', 'intent', 'informative', 'A handle that sticks on the workshop bench slows the repair of every handle.'),
		passage('understanding/2.2.2/intent/2', '2.2.2', 'intent', 'informative', 'A handle on the workshop bench is oiled before the repair.'),
		passage('understanding/3.3.3/intent/1', '3.3.3', 'intent', 'informative', 'A crate on the workshop bench holds parts for the repair.'),
		passage('understanding/3.3.3/examples/1', '3.3.3', 'examples', 'informative', filler('unrelated', 30)),
	],
};
const ids = result => result.passages.map(entry => entry.id);
const QUERY = 'The widget on the workshop bench was under repair';

// ---- 1. the module ---------------------------------------------------------
const pageContext = {};
vm.runInNewContext(fs.readFileSync(MODULE_PATH, 'utf8'), pageContext);
check('the module loads in Node and, as a page script, publishes the WorkbenchWcagRetrieval global',
	typeof Retrieval.retrieve === 'function' && typeof pageContext.WorkbenchWcagRetrieval.retrieve === 'function' && Object.isFrozen(Retrieval));
check('a snapshot of another format or version, or with no passages, is not usable',
	Retrieval.usable(SNAPSHOT) && !Retrieval.usable(null) && !Retrieval.usable(Object.assign({}, SNAPSHOT, { format: 'something-else' }))
	&& !Retrieval.usable(Object.assign({}, SNAPSHOT, { version: 2 })) && !Retrieval.usable(Object.assign({}, SNAPSHOT, { passages: [] })));
check('retrieving from a snapshot that is not usable returns nothing rather than failing',
	Retrieval.retrieve(null, { criteria: ['1.1.1'], query: QUERY }).passages.length === 0);

// ---- 2. mapped criteria first ---------------------------------------------
const one = Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1'], query: QUERY });
check('the mapped criterion\'s normative text comes first', ids(one)[0] === 'wcag22/1.1.1/sc' && one.passages[0].kind === 'normative');
check('its key sections follow in a fixed order: summary, the closest part of the intent, notes, definitions the check\'s words touch, failures, an example, techniques',
	JSON.stringify(ids(one).filter(id => one.passages.find(entry => entry.id === id).tier === 'mapped')) === JSON.stringify([
		'wcag22/1.1.1/sc',
		'understanding/1.1.1/brief',
		'understanding/1.1.1/intent/2',
		'wcag22/1.1.1/note/1',
		'wcag22/dfn/widget',
		'understanding/1.1.1/failures/1',
		'understanding/1.1.1/examples/1',
		'understanding/1.1.1/intent/1',
		'understanding/1.1.1/sufficient-techniques/1',
	]), ids(one).join(', '));
check('the part of the intent closest to the check\'s own words is chosen ahead of the first part',
	ids(one).indexOf('understanding/1.1.1/intent/2') < ids(one).indexOf('understanding/1.1.1/intent/1'));
check('with nothing to search with, the intent is taken from its start and no related passage is added',
	(() => {
		const bare = Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1'], query: '' });
		return ids(bare).includes('understanding/1.1.1/intent/1') && !ids(bare).includes('understanding/1.1.1/intent/2')
			&& bare.passages.every(entry => entry.tier === 'mapped') && !ids(bare).includes('wcag22/dfn/widget');
	})());
const two = Retrieval.retrieve(SNAPSHOT, { criteria: ['1.4.3', '1.1.1'], query: QUERY });
check('with two mapped criteria both normative texts come before anything else, in the check\'s own order',
	JSON.stringify(ids(two).slice(0, 2)) === JSON.stringify(['wcag22/1.4.3/sc', 'wcag22/1.1.1/sc']));
check('the mapped criteria take turns, so neither crowds the other out',
	JSON.stringify(ids(two).slice(2, 6)) === JSON.stringify(['understanding/1.4.3/brief', 'understanding/1.1.1/brief', 'understanding/1.4.3/intent/1', 'understanding/1.1.1/intent/2']),
	ids(two).slice(2, 6).join(', '));
check('a definition two mapped criteria use is sent once', ids(two).filter(id => id === 'wcag22/dfn/widget').length === 1);
check('a criterion the snapshot does not carry is passed over, and a repeated one is taken once',
	JSON.stringify(ids(Retrieval.retrieve(SNAPSHOT, { criteria: ['9.9.9', '1.1.1', '1.1.1'], query: '' })).filter(id => id.endsWith('/sc'))) === JSON.stringify(['wcag22/1.1.1/sc']));

// ---- 3. the search for related criteria -----------------------------------
const related = one.passages.filter(entry => entry.tier === 'related');
check('passages from criteria the check does not map come last', one.passages.findIndex(entry => entry.tier === 'related') === one.passages.filter(entry => entry.tier === 'mapped').length);
check('the search finds the other criteria whose text shares the check\'s words, one passage for each',
	JSON.stringify(related.map(entry => entry.criterion).sort()) === JSON.stringify(['2.2.2', '3.3.3'])
	&& new Set(related.map(entry => entry.criterion)).size === related.length, related.map(entry => entry.id).join(', '));
check('a criterion the mapped criterion\'s own text refers to is ranked ahead of an equal match',
	related[0].criterion === '3.3.3', related.map(entry => entry.id).join(', '));
check('a passage that shares nothing with the check is never added as related',
	!ids(one).includes('understanding/3.3.3/examples/1') && !ids(one).includes('wcag22/3.3.3/sc'));
check('a definition used only by other criteria is searched as related; one a mapped criterion uses is not',
	related.every(entry => entry.id !== 'wcag22/dfn/widget')
	&& Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1'], query: 'spare handle stock in a closed box' }).passages
		.some(entry => entry.id === 'wcag22/dfn/crate' && entry.tier === 'related'));
check('the number of related passages can be capped, down to none',
	Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1'], query: QUERY, relatedLimit: 1 }).passages.filter(entry => entry.tier === 'related').length === 1
	&& Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1'], query: QUERY, relatedLimit: 0 }).passages.every(entry => entry.tier === 'mapped'));
check('with no mapped criterion the search still returns what the check\'s words find',
	Retrieval.retrieve(SNAPSHOT, { criteria: [], query: QUERY }).passages.every(entry => entry.tier === 'related')
	&& Retrieval.retrieve(SNAPSHOT, { criteria: [], query: QUERY }).passages.length > 0);

// ---- 4. the budget ---------------------------------------------------------
const tight = Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1'], query: QUERY, budgetChars: 120 });
check('the passages returned never exceed the budget',
	[60, 120, 300, 1000].every(budgetChars => {
		const result = Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1', '1.4.3'], query: QUERY, budgetChars });
		return result.usedChars <= budgetChars && result.usedChars === result.passages.reduce((sum, entry) => sum + entry.text.length, 0);
	}));
check('under a tight budget the normative text is kept and the rest is cut from the end',
	ids(tight)[0] === 'wcag22/1.1.1/sc' && tight.passages.length < one.passages.length, ids(tight).join(', '));
const shared = Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1'], query: QUERY, budgetChars: 400 });
const unshared = Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1'], query: QUERY, budgetChars: 400, relatedLimit: 0 });
check('part of the budget is kept back for a related criterion when the search finds one',
	shared.passages.some(entry => entry.tier === 'related')
	&& shared.passages.filter(entry => entry.tier === 'mapped').length < unshared.passages.length,
	`${ids(shared).join(', ')} | ${ids(unshared).join(', ')}`);
check('the default budget is the one the request is sized for',
	one.budgetChars === Retrieval.DEFAULT_BUDGET_CHARS && Retrieval.DEFAULT_BUDGET_CHARS === 10000);

// ---- 5. determinism ---------------------------------------------------------
const again = Retrieval.retrieve(JSON.parse(JSON.stringify(SNAPSHOT)), { criteria: ['1.1.1'], query: QUERY });
check('the same check gives the same passages in the same order, from the same snapshot or a copy of it',
	JSON.stringify(Retrieval.retrieve(SNAPSHOT, { criteria: ['1.1.1'], query: QUERY })) === JSON.stringify(one)
	&& JSON.stringify(again) === JSON.stringify(one));
check('equal matches are ordered by passage id, whatever order the snapshot lists them in',
	(() => {
		const reversed = Object.assign({}, SNAPSHOT, { passages: SNAPSHOT.passages.slice().reverse() });
		const tie = snapshot => Retrieval.retrieve(snapshot, { criteria: [], query: 'unrelated unrelated lid crate' }).passages.map(entry => entry.id);
		return JSON.stringify(tie(SNAPSHOT)) === JSON.stringify(tie(reversed));
	})());
check('retrieval leaves the snapshot as it found it',
	JSON.stringify(SNAPSHOT.passages[0]) === JSON.stringify(passage('wcag22/1.1.1/sc', '1.1.1', 'sc', 'normative', 'Every widget shows a green lamp.'))
	&& !('tier' in SNAPSHOT.passages[0]));
check('every passage returned says where it came from and which tier chose it',
	one.passages.every(entry => entry.id && entry.url && entry.section && ['normative', 'informative'].includes(entry.kind) && ['mapped', 'related'].includes(entry.tier)));

// ---- 6. quotes ---------------------------------------------------------------
const TEXT = 'Every widget shows a green lamp,\nexcept on the bench.';
check('a quote is found when the passage holds it word for word', Retrieval.quoteFound(TEXT, 'widget shows a green lamp'));
check('white space is the one difference allowed', Retrieval.quoteFound(TEXT, ' green lamp,   except\n on the   bench. '));
check('a changed word, a changed case or changed punctuation is not found',
	!Retrieval.quoteFound(TEXT, 'widget shows a red lamp') && !Retrieval.quoteFound(TEXT, 'every widget') && !Retrieval.quoteFound(TEXT, 'green lamp except'));
check('an empty quote is never found', !Retrieval.quoteFound(TEXT, '') && !Retrieval.quoteFound(TEXT, '   ') && !Retrieval.quoteFound(TEXT, null));
check('a passage is named by its id, and its document by the family the id opens with',
	Retrieval.passageById(SNAPSHOT, 'wcag22/dfn/widget').section === 'definition' && Retrieval.passageById(SNAPSHOT, 'wcag22/1.1.1/nowhere') === null
	&& Retrieval.documentOf(Retrieval.passageById(SNAPSHOT, 'wcag22/dfn/widget')) === 'wcag22'
	&& Retrieval.documentOf(Retrieval.passageById(SNAPSHOT, 'understanding/1.1.1/brief')) === 'understanding');

// ---- 7. the bundled sources --------------------------------------------------
const bundled = require(path.join(ROOT, Retrieval.SNAPSHOT_SCRIPT));
const questionBank = require(path.join(ROOT, 'app', 'question-bank.js'));
const mappedSets = Object.values(questionBank.questionCriteriaMap || {}).map(list => list.map(String)).filter(list => list.length);
check('the question bank maps criteria to search with', mappedSets.length > 10, String(mappedSets.length));
check('for every check in the question bank the passages stay inside the budget and open with each mapped criterion\'s normative text',
	mappedSets.every(criteria => {
		const result = Retrieval.retrieve(bundled, { criteria, query: 'The filter chips cannot be reached with the keyboard and the focus indicator is hard to see' });
		const carried = Array.from(new Set(criteria)).filter(number => bundled.criteria[number]);
		return result.usedChars <= Retrieval.DEFAULT_BUDGET_CHARS
			&& carried.every((number, index) => result.passages[index] && result.passages[index].id === `wcag22/${number}/sc`);
	}));
const contrast = () => Retrieval.retrieve(bundled, { criteria: ['1.4.3'], query: 'The focus indicator on the buttons is hard to see and the icon borders are faint' });
check('over the bundled sources a check about contrast also brings a passage from a related criterion',
	contrast().passages.some(entry => entry.tier === 'related' && entry.criterion && entry.criterion !== '1.4.3'),
	contrast().passages.map(entry => entry.id).join(', '));
check('over the bundled sources the same check gives the same passages twice', JSON.stringify(contrast()) === JSON.stringify(contrast()));

// ---- 8. loading on demand -----------------------------------------------------
(async () => {
	const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', { runScripts: 'outside-only' });
	const view = dom.window;
	const scripts = () => Array.from(view.document.querySelectorAll('script[data-fettle-wcag-sources]'));

	const failing = Retrieval.loadSnapshot(view);
	check('the snapshot is asked for with one script element, at the path the packages ship it under',
		scripts().length === 1 && scripts()[0].getAttribute('src') === Retrieval.SNAPSHOT_SCRIPT && Retrieval.SNAPSHOT_SCRIPT === 'vendor/wcag-sources.js');
	check('a second request while the first is pending shares it', Retrieval.loadSnapshot(view) === failing && scripts().length === 1);
	scripts()[0].dispatchEvent(new view.Event('error'));
	check('a file that cannot be read rejects with a reason, and its script element is removed',
		await failing.then(() => false, error => typeof error?.message === 'string' && error.message.trim().length > 0) && scripts().length === 0);

	const empty = Retrieval.loadSnapshot(view);
	scripts()[0].dispatchEvent(new view.Event('load'));
	check('a script that loads without publishing a usable snapshot is a failure too',
		await empty.then(() => false, () => true) && scripts().length === 0);

	const slow = Retrieval.loadSnapshot(view, { timeoutMs: 20 });
	check('a load that never settles gives up, so a pass waiting on it is not left waiting',
		await slow.then(() => false, () => true) && scripts().length === 0);

	const working = Retrieval.loadSnapshot(view);
	view.WcagSources = SNAPSHOT;
	scripts()[0].dispatchEvent(new view.Event('load'));
	check('after a failure the next request tries again, and resolves with the snapshot once it is there',
		await working === SNAPSHOT && scripts().length === 1);
	check('once loaded, the snapshot is returned without another script element',
		await Retrieval.loadSnapshot(view) === SNAPSHOT && scripts().length === 1);
	check('with no page to load into, the request is refused rather than thrown',
		await Retrieval.loadSnapshot(null).then(() => false, () => true));
	view.close();

	// A page that does not sit beside the snapshot names where it is.
	const panelDom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', { runScripts: 'outside-only' });
	const panelView = panelDom.window;
	const elsewhere = Retrieval.loadSnapshot(panelView, { src: '../vendor/wcag-sources.js' });
	const panelScripts = Array.from(panelView.document.querySelectorAll('script[data-fettle-wcag-sources]'));
	check('a page elsewhere in the package names the snapshot’s path, and that is the one asked for',
		panelScripts.length === 1 && panelScripts[0].getAttribute('src') === '../vendor/wcag-sources.js');
	panelScripts[0].dispatchEvent(new panelView.Event('error'));
	await elsewhere.then(() => false, () => true);
	const defaulted = Retrieval.loadSnapshot(panelView, { src: '' });
	const defaultScripts = Array.from(panelView.document.querySelectorAll('script[data-fettle-wcag-sources]'));
	check('an empty path falls back to the snapshot’s own',
		defaultScripts.length === 1 && defaultScripts[0].getAttribute('src') === Retrieval.SNAPSHOT_SCRIPT);
	defaultScripts[0].dispatchEvent(new panelView.Event('error'));
	await defaulted.then(() => false, () => true);
	panelView.close();

	console.log(failures ? `\nFAILED (${failures})` : '\nAll WCAG sources retrieval checks passed');
	process.exit(failures ? 1 : 0);
})();
