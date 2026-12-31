// why-test: data-loss – a storage write made just before a deliberate reload can be dropped by the browser; the carry must restore it exactly.
//
// The storage carry in index.html's first inline script, run in a Node vm
// against fake storage areas: a snapshot written into window.name and
// restored on a reload makes each area match it (keys set, overwritten and
// removed) and empties window.name; a carry that does not parse, or one met
// on a document that is not a reload, changes nothing and is still emptied;
// a write the storage refuses leaves the area as it was.
//
// Run: node tests/js/smoke_reload_carry.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const MARKER = 'fettle-reload-carry:';

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`); }
}

const markup = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const inlineScripts = Array.from(markup.matchAll(/<script>([\s\S]*?)<\/script>/g)).map(match => match[1]);
const carrySource = inlineScripts.find(source => source.includes('FettleReloadCarry'));
// Storage is read first by the theme script, so the carry has to run before
// any script on the page; the order is only visible in the markup.
check('the carry is the first script index.html runs', !!carrySource && inlineScripts[0] === carrySource
	&& markup.indexOf(carrySource) < markup.search(/<script\s+src=/));

function fakeStorage(entries = {}, { quota = Infinity } = {}) {
	const store = new Map(Object.entries(entries));
	const used = () => [...store].reduce((total, [key, value]) => total + key.length + value.length, 0);
	return {
		store,
		get length() { return store.size; },
		key(index) { return index < store.size ? [...store.keys()][index] : null; },
		getItem(key) { return store.has(key) ? store.get(key) : null; },
		setItem(key, value) {
			const previous = store.has(key) ? key.length + store.get(key).length : 0;
			if (used() - previous + key.length + String(value).length > quota) {
				const error = new Error('The quota has been exceeded.');
				error.name = 'QuotaExceededError';
				throw error;
			}
			store.set(key, String(value));
		},
		removeItem(key) { store.delete(key); },
	};
}

function fakeWindow({ name = '', local = {}, session = {}, navigation = 'reload', localQuota } = {}) {
	return {
		name,
		localStorage: fakeStorage(local, { quota: localQuota }),
		sessionStorage: fakeStorage(session),
		performance: { getEntriesByType: type => (type === 'navigation' ? [{ type: navigation }] : []) },
	};
}

// Runs the inline script as the page would, against `view` as its window.
function boot(view) {
	vm.runInNewContext(carrySource, { window: view });
	return view;
}

const plain = map => Object.fromEntries(map.store);
const carryOf = (local, session) => MARKER + JSON.stringify({ local, session });

console.log('Restoring a carry on a reload');
{
	const view = boot(fakeWindow({
		name: carryOf(
			{ a11yAuditData: '{"title":"Written"}', a11yTheme: 'dark', a11yLastModified: '200' },
			{ a11yTabReclaim: '1' },
		),
		local: { a11yTheme: 'dark', a11yLastModified: '100', a11yGuidedState: '{"step":3}' },
		session: { fettleAiSession: 'stale' },
	}));
	check('a key missing from storage is set from the carry', view.localStorage.getItem('a11yAuditData') === '{"title":"Written"}');
	check('a key holding another value is overwritten', view.localStorage.getItem('a11yLastModified') === '200');
	check('a key the carry does not hold is removed', view.localStorage.getItem('a11yGuidedState') === null);
	check('localStorage ends exactly as the carry', JSON.stringify(plain(view.localStorage)) === JSON.stringify({ a11yTheme: 'dark', a11yLastModified: '200', a11yAuditData: '{"title":"Written"}' }),
		JSON.stringify(plain(view.localStorage)));
	check('sessionStorage ends exactly as the carry', JSON.stringify(plain(view.sessionStorage)) === JSON.stringify({ a11yTabReclaim: '1' }),
		JSON.stringify(plain(view.sessionStorage)));
	check('window.name is emptied', view.name === '');
	check('the page is given snapshot and restore', typeof view.FettleReloadCarry?.snapshot === 'function' && typeof view.FettleReloadCarry?.restore === 'function');
}

console.log('Clearing storage through a carry');
{
	const view = boot(fakeWindow({ name: carryOf({}, {}), local: { a11yAuditData: '{"title":"Old"}', a11yGuidedState: '{}' }, session: { a11yTabReclaim: '1' } }));
	check('an empty carry empties both areas', view.localStorage.length === 0 && view.sessionStorage.length === 0,
		`${JSON.stringify(plain(view.localStorage))} ${JSON.stringify(plain(view.sessionStorage))}`);
	check('window.name is emptied', view.name === '');
}

console.log('Taking a snapshot');
{
	const leaving = boot(fakeWindow({ local: { a11yAuditData: '{"title":"New"}' }, session: { a11yPackDraft: 'draft' } }));
	leaving.FettleReloadCarry.snapshot(leaving);
	check('the snapshot is written into window.name behind the marker', leaving.name.startsWith(MARKER));
	const arriving = boot(fakeWindow({ name: leaving.name, local: {}, session: {} }));
	check('a snapshot taken on one document is restored on the reload',
		arriving.localStorage.getItem('a11yAuditData') === '{"title":"New"}' && arriving.sessionStorage.getItem('a11yPackDraft') === 'draft'
		&& arriving.name === '');
}

console.log('Reloading practice with a real AI connection');
{
	const local = { a11yAiKey: 'fixture-key', a11yAiKeyOrigin: 'https://ai.example.test' };
	const session = { fettleAiConfig: '{"apiKey":"fixture-key"}' };
	const leaving = boot(fakeWindow({ local: { ...local, a11yTutorialState: '{}' }, session }));
	leaving.FettleReloadCarry.snapshot(leaving, true);
	check('the practice carry contains neither credential nor origin', !/a11yAiKey|fettleAiConfig|fixture-key/.test(leaving.name));
	const arriving = boot(fakeWindow({ name: leaving.name, local, session }));
	check('the practice state is restored without changing the real AI connection',
		arriving.localStorage.getItem('a11yTutorialState') === '{}' && arriving.name === ''
		&& Object.entries(local).every(([key, value]) => arriving.localStorage.getItem(key) === value)
		&& arriving.sessionStorage.getItem('fettleAiConfig') === session.fettleAiConfig);
}

console.log('A carry that does not parse');
[
	MARKER + '{not json',
	MARKER + '"a string"',
	MARKER + JSON.stringify({ local: { a11yAuditData: 5 }, session: {} }),
	MARKER + JSON.stringify({ local: ['a11yAuditData'], session: {} }),
	MARKER + JSON.stringify({ session: {} }),
].forEach(name => {
	const view = boot(fakeWindow({ name, local: { a11yAuditData: '{"title":"Kept"}' }, session: { a11yTabReclaim: '1' } }));
	check(`${JSON.stringify(name.slice(MARKER.length, MARKER.length + 30))} leaves storage untouched and empties window.name`,
		view.localStorage.getItem('a11yAuditData') === '{"title":"Kept"}' && view.localStorage.length === 1
		&& view.sessionStorage.getItem('a11yTabReclaim') === '1' && view.name === '', `name=${JSON.stringify(view.name)}`);
});

console.log('A carry on a document that is not a reload');
{
	const view = boot(fakeWindow({ name: carryOf({ a11yAiEndpoint: 'https://elsewhere.test' }, {}), navigation: 'navigate', local: { a11yAuditData: '{"title":"Kept"}' } }));
	check('storage is untouched', view.localStorage.getItem('a11yAuditData') === '{"title":"Kept"}' && view.localStorage.getItem('a11yAiEndpoint') === null);
	check('window.name is emptied', view.name === '');
}

console.log('A window.name that is not a carry');
{
	const view = boot(fakeWindow({ name: 'someone-else', local: { a11yAuditData: '{"title":"Kept"}' } }));
	check('it and storage are left alone', view.name === 'someone-else' && view.localStorage.getItem('a11yAuditData') === '{"title":"Kept"}');
}

console.log('A write the storage refuses');
{
	const before = { a11yAuditData: '{"title":"Kept"}', a11yGuidedState: '{"step":1}' };
	const view = boot(fakeWindow({
		name: carryOf({ a11yAuditData: 'x'.repeat(500), a11yTheme: 'dark' }, { a11yTabReclaim: '1' }),
		local: before,
		localQuota: 200,
	}));
	check('localStorage is left as it was', JSON.stringify(plain(view.localStorage)) === JSON.stringify(before), JSON.stringify(plain(view.localStorage)));
	check('sessionStorage is still restored', view.sessionStorage.getItem('a11yTabReclaim') === '1');
	check('window.name is emptied', view.name === '');
}

if (failures) {
	console.error(`\n${failures} reload carry check(s) failed.`);
	process.exit(1);
}
console.log('\nAll reload carry checks passed.');
process.exit(0);
