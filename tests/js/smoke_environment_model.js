// why-test: logic – browser relations, delete consequences and old-text migration
//
// Focused smoke for the test environment record. Proves: an entry used in a
// browser shows on that browser's row; a name is listed once; deleting a
// browser takes it out of every entry and names the ones left with no
// browser, without touching the record it was given; old flat fields become
// entries, with free text kept as notes; the flat fields derived from a
// record fold back into it unchanged, and changes made to them elsewhere
// reach it; the report lines pair each entry with its browsers; and the
// browser the page runs in is read from its user agent.
//
// Run: node tests/js/smoke_environment_model.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const E = require(path.join(__dirname, '..', '..', 'app', 'workbench-environment.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Chrome b1, Firefox b2, Safari b3; NVDA in Chrome and Firefox, VoiceOver in
// Safari only, WAVE in Firefox, a Pixel 8 emulated in Firefox, an iPhone
// with its own browser.
function sample() {
	let env = E.empty();
	const step = (group, fields) => { const result = E.add(env, group, fields); env = result.env; return result.entry; };
	const chrome = step('browsers', { name: 'Chrome', version: '131' });
	const firefox = step('browsers', { name: 'Firefox', version: '133' });
	const safari = step('browsers', { name: 'Safari', version: '18' });
	step('at', { name: 'NVDA', version: '2024.4', browsers: [chrome.id, firefox.id] });
	step('at', { name: 'VoiceOver on macOS', browsers: [safari.id] });
	step('tools', { name: 'WAVE', browsers: [firefox.id] });
	step('devices', { name: 'Pixel 8', kind: 'emulated', browser: firefox.id });
	step('devices', { name: 'iPhone 15', kind: 'native', mobileBrowser: 'Safari on iOS' });
	return { env, chrome, firefox, safari };
}

console.log('Relations');
{
	const { env, chrome, firefox, safari } = sample();
	// [browser, names used in it]
	[
		[chrome, ['NVDA']],
		[firefox, ['NVDA', 'WAVE', 'Pixel 8']],
		[safari, ['VoiceOver on macOS']],
	].forEach(([browser, names]) => check(`${browser.name} lists what was used in it`, same(E.usedWith(env, browser.id), names), JSON.stringify(E.usedWith(env, browser.id))));
	const duplicate = E.add(env, 'at', { name: ' nvda ' });
	check('a name already listed is refused, whatever its case and spacing', duplicate.error === 'duplicate' && duplicate.entry.name === 'NVDA');
	check('an entry needs a name', E.add(env, 'tools', { name: '  ' }).error === 'name');
	const stray = E.add(env, 'at', { name: 'JAWS', browsers: ['b99', chrome.id] });
	check('a link to a browser not listed is dropped', same(stray.entry.browsers, [chrome.id]));
	const native = E.add(env, 'devices', { name: 'iPad', kind: 'native', browser: chrome.id }).entry;
	check('a native device names its own browser, never one of the table', native.browser === '');
}

console.log('Delete consequences');
{
	const { env, firefox, safari } = sample();
	const frozen = JSON.stringify(env);
	const lostFirefox = E.remove(env, 'browsers', firefox.id);
	const nvda = E.findByName(lostFirefox.env, 'at', 'NVDA');
	const wave = E.findByName(lostFirefox.env, 'tools', 'WAVE');
	const pixel = E.findByName(lostFirefox.env, 'devices', 'Pixel 8');
	check('an entry used in other browsers too keeps them', nvda.browsers.length === 1 && !E.needsBrowser('at', nvda));
	check('an entry used only there is left with no browser and flagged', E.needsBrowser('tools', wave) && E.needsBrowser('devices', pixel));
	check('the orphans are named, in group order', same(lostFirefox.orphans.map(item => item.entry.name), ['WAVE', 'Pixel 8']));
	check('the record passed in is unchanged, so it serves as the undo', JSON.stringify(env) === frozen);
	const lostSafari = E.remove(env, 'browsers', safari.id);
	check('deleting the only browser of a screen reader flags it', same(lostSafari.orphans.map(item => item.entry.name), ['VoiceOver on macOS']));
	const lostDevice = E.remove(env, 'devices', E.findByName(env, 'devices', 'iPhone 15').id);
	check('deleting anything other than a browser leaves no orphans', lostDevice.orphans.length === 0);
}

console.log('Migration of old fields');
{
	const legacy = {
		browsers: ['Chrome', 'Firefox'],
		browserVersions: { Chrome: '125' },
		assistiveTech: ['NVDA 2024.4 with Chrome and Firefox', 'VoiceOver on iOS', 'JAWS with Brave', 'nvda'],
		automatedTools: ['axe', 'Other'],
		automatedToolOther: 'Auditpad Scanner, Lighthouse',
		'ios-device': 'iPhone 14 (physical device), Safari',
		'android-device': '',
	};
	const env = E.fromLegacy(legacy);
	const chrome = E.findByName(env, 'browsers', 'Chrome');
	const firefox = E.findByName(env, 'browsers', 'Firefox');
	// [label, actual, expected]
	[
		['browsers keep their versions', env.browsers.map(b => [b.name, b.version]), [['Chrome', '125'], ['Firefox', '']]],
		['"name version with browsers" splits into its parts', E.findByName(env, 'at', 'NVDA'), { id: E.findByName(env, 'at', 'NVDA').id, name: 'NVDA', version: '2024.4', browsers: [chrome.id, firefox.id] }],
		['a name with no listed browser stays as typed', env.at.map(a => a.name), ['NVDA', 'VoiceOver on iOS', 'JAWS with Brave']],
		['each tool, named ones and Other ones, is an entry', env.tools.map(t => t.name), ['axe DevTools', 'Auditpad Scanner', 'Lighthouse']],
		['free device text is kept as a note, an empty field leaves none', env.notes.map(n => [n.source, n.text]), [['ios', 'iPhone 14 (physical device), Safari']]],
	].forEach(([label, actual, expected]) => check(label, same(actual, expected), JSON.stringify(actual)));
	const flat = E.legacyFields(env);
	check('the derived flat fields keep the old values a reader uses', same(flat.browsers, ['Chrome', 'Firefox']) && flat.browserVersions.Chrome === '125'
		&& same(flat.automatedTools, ['axe', 'Other']) && flat.automatedToolOther === 'Auditpad Scanner, Lighthouse'
		&& flat['ios-device'] === legacy['ios-device'], JSON.stringify(flat));
	check('an empty audit migrates to an empty record', !E.hasEntries(E.fromLegacy({})));
}

console.log('Reconciling flat fields written elsewhere');
{
	const { env } = sample();
	const flat = E.legacyFields(env);
	const round = E.reconcile(env, flat);
	check('a record matches the flat fields derived from it', !round.changed && same(round.env, E.normalise(env)));
	const typed = E.add(env, 'at', { name: 'JAWS 2025 with Chrome', browsers: [env.browsers[1].id] }).env;
	check('a name typed with a number and a browser in it stays one entry with its own browsers',
		!E.reconcile(typed, E.legacyFields(typed)).changed);
	// [label, change to the flat fields, what the record shows after]
	[
		['a browser ticked elsewhere is added with its version', pd => { pd.browsers.push('Edge'); pd.browserVersions.Edge = '130'; },
			next => same(E.findByName(next, 'browsers', 'Edge'), { id: 'b4', name: 'Edge', version: '130' })],
		['a browser unticked elsewhere is deleted, with its links', pd => { pd.browsers = pd.browsers.filter(name => name !== 'Safari'); },
			next => !E.findByName(next, 'browsers', 'Safari') && E.needsBrowser('at', E.findByName(next, 'at', 'VoiceOver on macOS'))],
		['a version changed elsewhere is taken', pd => { pd.browserVersions.Chrome = '132'; },
			next => E.findByName(next, 'browsers', 'Chrome').version === '132'],
		['the browsers an entry was used with survive a name list without them', pd => { pd.assistiveTech = ['NVDA', 'VoiceOver on macOS', 'TalkBack']; },
			next => E.findByName(next, 'at', 'NVDA').browsers.length === 2 && !!E.findByName(next, 'at', 'TalkBack')],
		['a tool unticked elsewhere is deleted', pd => { pd.automatedTools = []; },
			next => next.tools.length === 0],
		['text added to the iOS field elsewhere becomes a note beside the device', pd => { pd['ios-device'] = `${pd['ios-device']}, iPad Air`; },
			next => same(next.notes.map(n => n.text), ['iPad Air']) && next.devices.length === 2],
		['a cleared iOS field leaves the devices alone', pd => { pd['ios-device'] = ''; },
			next => next.devices.length === 2],
	].forEach(([label, change, holds]) => {
		const pd = JSON.parse(JSON.stringify(flat));
		change(pd);
		const result = E.reconcile(env, pd);
		check(label, holds(result.env), JSON.stringify(result.env));
		const again = E.reconcile(result.env, pd);
		check(`${label}, and folding it in twice changes nothing more`, !again.changed);
	});
}

console.log('Report lines');
{
	const { env } = sample();
	const words = {
		labels: { browsers: 'B', at: 'A', tools: 'T', devices: 'D' },
		with: 'w/', emulatedIn: 'e/', emulated: 'e', ios: 'I', android: 'R',
		join: names => names.join(' + '),
	};
	const lines = E.reportLines(env, words);
	// [group, items]
	[
		['browsers', ['Chrome 131', 'Firefox 133', 'Safari 18']],
		['at', ['NVDA 2024.4 w/ Chrome + Firefox', 'VoiceOver on macOS w/ Safari']],
		['tools', ['WAVE w/ Firefox']],
		['devices', ['Pixel 8 e/ Firefox', 'iPhone 15 w/ Safari on iOS']],
	].forEach(([group, items]) => {
		const line = lines.find(item => item.group === group);
		check(`the ${group} line pairs each entry with what it ran in`, !!line && same(line.items, items) && line.text.startsWith(`${words.labels[group]}: `), JSON.stringify(line));
	});
	const bare = E.reportLines(E.remove(env, 'browsers', E.findByName(env, 'browsers', 'Firefox').id).env, words);
	check('an entry left with no browser prints on its own', same(bare.find(item => item.group === 'tools').items, ['WAVE']));
	check('a group with no entries prints no line', E.reportLines(E.add(E.empty(), 'browsers', { name: 'Edge' }).env, words).length === 1);
}

console.log('This browser');
{
	// [user agent, expected]
	[
		['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', { name: 'Chrome', version: '131' }],
		['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', { name: 'Edge', version: '131' }],
		['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', { name: 'Firefox', version: '133' }],
		['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', { name: 'Safari', version: '18' }],
		['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0', null],
	].forEach(([ua, expected]) => check(`reads ${expected ? expected.name : 'no listed browser'}`, same(E.currentBrowser(ua), expected), JSON.stringify(E.currentBrowser(ua))));
	const { env } = sample();
	const offered = E.suggestions(env, 'browsers', 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0');
	check('this browser leads the suggestions with its version, the rest carry none', offered[0].name === 'Firefox' && offered[0].current && offered[0].version === '133' && offered.slice(1).every(item => !item.version));
	check('a suggestion already listed is marked', offered.find(item => item.name === 'Chrome').listed && !offered.find(item => item.name === 'Edge').listed);
}

console.log(failures ? `\nFAILED (${failures})` : '\nAll environment model checks passed');
process.exit(failures ? 1 : 0);
