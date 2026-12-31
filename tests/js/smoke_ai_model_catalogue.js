// Focused smoke for the shared AI model catalogue (ai-model-catalogue.js).
//
// Both products take the list of models on offer, the request that asks a
// service for it, the end of a request the auditor's typing has overtaken,
// the pause before a new address is asked, the status line and the picker's
// rows from this one module. Driven here directly, with a stub client and
// hand-run timers, so every path settles without a network or a page.
//
// Run: node tests/js/smoke_ai_model_catalogue.js
'use strict';

process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const FettleAiModels = require(path.join(ROOT, 'app', 'ai-model-catalogue.js'));
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const ScannerAiScanner = require(path.join(ROOT, 'extension', 'shared', 'ai-scanner.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const ADDRESS = 'https://models.example.test/v1';
const OTHER = 'https://other.example.test/v1';

// A client factory whose listings answer when the smoke says so.
function stubClients() {
	const asked = [];
	const createClient = settings => ({
		listModels(signal) {
			return new Promise((resolve, reject) => {
				const call = { settings, signal, resolve, reject, aborted: false };
				if (signal) signal.addEventListener('abort', () => { call.aborted = true; });
				asked.push(call);
			});
		},
	});
	return { asked, createClient };
}

// Timers the smoke runs by hand.
function handTimers() {
	const pending = new Map();
	let next = 1;
	return {
		pending,
		setTimeout: (run, ms) => { const id = next++; pending.set(id, { run, ms }); return id; },
		clearTimeout: id => { pending.delete(id); },
		runAll() { const due = [...pending.values()]; pending.clear(); due.forEach(item => item.run()); },
	};
}

(async () => {
	console.log('AI model catalogue proof');

	// ---- one address rule, owned by the client ----
	check('one service address rule: spaces and trailing slashes go',
		FettleAi.serviceKey('  https://a.example.test/v1///  ') === 'https://a.example.test/v1' && FettleAi.serviceKey(null) === '');
	check('the cache key is the address rule plus the key',
		FettleAiModels.cacheKey(' https://a.example.test/v1/ ', 'k') === 'https://a.example.test/v1\nk');
	check('the worker matches a stored list through the same address rule',
		ScannerAiScanner.offeredModelsFor({}, { service: `${ADDRESS}/`, models: ['example/one'] }, ` ${ADDRESS} `).some(item => item.id === 'example/one'));

	// ---- discovery that succeeds ----
	{
		const { asked, createClient } = stubClients();
		const settled = [];
		const catalogue = FettleAiModels.createCatalogue({ createClient, onSettle: (held, pair) => settled.push({ held, pair }) });
		const source = { baseUrl: ADDRESS, apiKey: 'key-one' };
		check('nothing is on offer before a list is asked for', catalogue.offered(source).status === 'none');
		check('a request starts for a whole https address and a key', catalogue.discover(source) === true);
		check('the pair shows as loading while it is asked', catalogue.offered(source).status === 'loading'
			&& catalogue.status(source).key === 'loading');
		check('a pair already being asked is not asked twice', catalogue.discover(source) === false);
		await tick();
		check('the client is built with the address and the key', asked.length === 1 && asked[0].settings.baseUrl === ADDRESS && asked[0].settings.apiKey === 'key-one');
		asked[0].resolve({ available: true, models: ['example/b', 'example/a'], details: [{ id: 'example/b', context: 8000 }, { id: 'example/a' }] });
		await tick();
		const held = catalogue.offered(source);
		check('a listing that answers is held for the pair', held.status === 'ready' && held.discovered === true && held.models.length === 2);
		check('the settled listing is reported with its pair', settled.length === 1 && settled[0].pair.baseUrl === ADDRESS && settled[0].held === held);
		const line = catalogue.status(source);
		check('the status line counts a list the service gave', line.key === 'loaded' && line.params.count === 2);
		check('a pair that answered is not asked again', catalogue.discover(source) === false);
		check('another key on the same address has no list yet', catalogue.offered({ baseUrl: ADDRESS, apiKey: 'key-two' }).status === 'none');
	}

	// ---- discovery that fails keeps its reason ----
	{
		const { asked, createClient } = stubClients();
		const catalogue = FettleAiModels.createCatalogue({ createClient });
		const source = { baseUrl: ADDRESS, apiKey: 'key-one' };
		catalogue.discover(source);
		await tick();
		asked[0].resolve({ available: false, error: { ok: false, code: 'forbidden', status: 403, providerMessage: 'Key not allowed here' } });
		await tick();
		const line = catalogue.status(source);
		check('a failed listing keeps the code and the service\'s words for the status line',
			line.key === 'failed' && line.params.error.code === 'forbidden' && line.params.error.providerMessage === 'Key not allowed here',
			JSON.stringify(line));
		check('a pair whose listing failed is asked again', catalogue.discover(source) === true);
		await tick();
		asked[1].reject(new TypeError('Failed to fetch'));
		await tick();
		check('a listing that throws fails as a network failure', catalogue.status(source).params.error.code === 'network');
		catalogue.record(ADDRESS, 'key-one', []);
		check('a listing with no usable model fails with a code of its own',
			catalogue.status(source).key === 'failed' && catalogue.status(source).params.error.code === FettleAiModels.EMPTY_LIST);
	}

	// ---- a request the typing has overtaken is ended ----
	{
		const { asked, createClient } = stubClients();
		const settled = [];
		const catalogue = FettleAiModels.createCatalogue({ createClient, onSettle: held => settled.push(held) });
		catalogue.discover({ baseUrl: ADDRESS, apiKey: 'key-one' });
		await tick();
		check('a request for the pair still in the form is left running', catalogue.cancelStale(ADDRESS, 'key-one') === false && !asked[0].aborted);
		check('a request for a pair no longer in the form is ended', catalogue.cancelStale(OTHER, 'key-one') === true && asked[0].aborted === true);
		check('the ended pair is forgotten rather than left loading', catalogue.offered({ baseUrl: ADDRESS, apiKey: 'key-one' }).status === 'none');
		asked[0].resolve({ available: true, models: ['example/late'] });
		await tick();
		check('an ended request\'s late answer is not held or reported',
			catalogue.offered({ baseUrl: ADDRESS, apiKey: 'key-one' }).status === 'none' && settled.length === 0);
	}

	// ---- addresses that are not asked ----
	{
		const { asked, createClient } = stubClients();
		const catalogue = FettleAiModels.createCatalogue({ createClient });
		check('an address that is not yet whole is not asked', catalogue.discover({ baseUrl: 'https://', apiKey: 'k' }) === false);
		check('no key, no request', catalogue.discover({ baseUrl: ADDRESS, apiKey: '' }) === false);
		check('a key is not sent to plain http on another machine', catalogue.discover({ baseUrl: 'http://models.example.test/v1', apiKey: 'k' }) === false);
		check('the status line says why for plain http', catalogue.status({ baseUrl: 'http://models.example.test/v1', apiKey: 'k' }).key === 'insecure');
		check('plain http on this machine is asked', catalogue.discover({ baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'k' }) === true);
		await tick();
		check('only the loopback address reached the client', asked.length === 1 && asked[0].settings.baseUrl === 'http://127.0.0.1:9/v1');
	}

	// ---- a product's own list belongs to its address ----
	{
		const { asked, createClient } = stubClients();
		const catalogue = FettleAiModels.createCatalogue({ createClient });
		const own = { ownModels: [{ id: 'example/own', label: 'Own model' }], ownService: `${ADDRESS}/`, apiKey: 'k' };
		const saved = catalogue.offered(own);
		check('with no address given, the own list is offered for its own address', saved.status === 'ready' && saved.discovered === false && saved.models[0].id === 'example/own');
		check('an own list says nothing on the status line', catalogue.status(own).key === '');
		check('an own list is not asked for again', catalogue.discover(Object.assign({}, own, { baseUrl: ADDRESS })) === false);
		check('another address does not get the own list', catalogue.offered(Object.assign({}, own, { baseUrl: OTHER })).status === 'none');
		await tick();
		check('nothing was asked of the service', asked.length === 0);
	}

	// ---- typing pauses before a new pair is asked ----
	{
		const timers = handTimers();
		const catalogue = FettleAiModels.createCatalogue({ createClient: stubClients().createClient, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
		let runs = 0;
		catalogue.schedule(() => { runs += 1; });
		catalogue.schedule(() => { runs += 10; });
		check('a second keystroke replaces the first wait', timers.pending.size === 1 && [...timers.pending.values()][0].ms === FettleAiModels.DEBOUNCE_MS);
		timers.runAll();
		check('only the last wait runs', runs === 10);
		catalogue.schedule(() => { runs += 100; });
		catalogue.discover({ baseUrl: ADDRESS, apiKey: 'k' });
		check('asking at once ends the wait', timers.pending.size === 0 && runs === 10);
	}

	// ---- the picker's rows ----
	{
		const models = [
			{ id: 'example/text-large', label: 'Large text', vision: false },
			{ id: 'example/vision-small', label: 'Small vision', vision: true },
			{ id: 'example/vision-large', label: '', vision: true },
		];
		const all = FettleAiModels.pickerView(models, { query: '', chosen: 'example/vision-small' });
		check('an unfiltered view counts every model and names the chosen one by its label',
			all.total === 3 && all.shown === 3 && all.chosenName === 'Small vision' && all.rows.every((row, index) => row.index === index));
		const filtered = FettleAiModels.pickerView(models, { query: ' large ', chosen: '', emptyLabel: 'Use the text model' });
		check('the filter narrows the rows and keeps the total',
			filtered.total === 3 && filtered.shown === 2 && filtered.rows[0].kind === 'empty' && filtered.chosenName === 'Use the text model',
			JSON.stringify(filtered.rows.map(row => row.id)));
		const images = FettleAiModels.pickerView(models, { images: true, chosen: 'example/typed-name' });
		check('a picker that sends images lists the models that take them, and keeps a name not listed',
			images.total === 2 && images.rows.some(row => row.kind === 'kept' && row.id === 'example/typed-name') && images.chosenName === 'example/typed-name');
		const none = FettleAiModels.pickerView(models, {});
		check('with nothing chosen and no first row, the product names the state', none.chosenName === '');
		const folded = FettleAiModels.foldRows(all, true);
		check('unfiltered, the chosen row shows and the rest fold', folded.head.length === 1 && folded.head[0].id === 'example/vision-small' && folded.rest.length === 2);
		check('filtered or already behind a disclosure, nothing folds',
			FettleAiModels.foldRows(filtered, true).rest.length === 0 && FettleAiModels.foldRows(all, false).rest.length === 0);
	}

	// ---- what a model control holds ----
	{
		const choice = FettleAiModels.featureModelChoice;
		check('a typed name in a text input is typed', JSON.stringify(choice({ type: 'text', value: ' example/a ', dataset: {} })) === JSON.stringify({ value: 'example/a', typed: true }));
		check('a listed choice in the picker store is not typed', choice({ type: 'hidden', value: 'example/a', dataset: {} }).typed === false);
		check('a name kept as typed in the picker store stays typed', choice({ type: 'hidden', value: 'example/a', dataset: { typed: 'true' } }).typed === true);
		check('no control holds nothing', choice(null).value === '' && choice({ type: 'text', value: '', dataset: {} }).typed === false);
	}

	if (failures) {
		console.error(`\n${failures} AI model catalogue check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll AI model catalogue checks passed.');
	process.exit(0);
})();
