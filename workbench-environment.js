/* Auditpad Workbench test environment: the browsers, assistive technology,
   automated tools and mobile devices an audit was tested with, as entries
   rather than prose, so the report can say which tool ran in which browser.

   The record lives at projectDetails.environment:
     { browsers: [{ id, name, version }],
       at:       [{ id, name, version, browsers: [browser ids] }],
       tools:    [{ id, name, version, browsers: [browser ids] }],
       devices:  [{ id, name, kind: 'native'|'emulated', browser, mobileBrowser }],
       notes:    [{ id, source: 'ios'|'android', text }] }
   A native device names its own mobile browser in `mobileBrowser`; an
   emulated one points at a desktop browser of the table through `browser`.
   A note keeps free text typed into the older iOS and Android fields until
   the auditor turns it into a device, so no typed value is lost.

   The flat fields every other part of the Workbench, the Scanner exchange
   and the Python report generator's methodology sentence read (browsers, browserVersions,
   assistiveTech, automatedTools, automatedToolOther, ios-device,
   android-device) are derived from the record by legacyFields. Code that
   still writes those fields (a Scanner import, an older Workbench) is
   folded back in by reconcile, which matches entries by name
   and keeps everything the flat fields cannot carry: versions of assistive
   technology and tools, and which browsers each was used with.

   Pure: every function returns new values and never touches the one it is
   given. UMD: browser global `WorkbenchEnvironment`, module in Node; loads
   after workbench-utils.js, whose joinWords joins every list here. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'));
	} else {
		root.WorkbenchEnvironment = factory(root.WorkbenchUtils);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (utils) {
	'use strict';

	if (!utils || typeof utils.joinWords !== 'function') throw new Error('workbench-environment.js needs workbench-utils.js loaded first');

	const GROUPS = Object.freeze(['browsers', 'at', 'tools', 'devices']);
	// The groups whose entries list the browsers they were used with.
	const LINKED = Object.freeze(['at', 'tools']);
	const ID_PREFIX = Object.freeze({ browsers: 'b', at: 'a', tools: 't', devices: 'd', notes: 'n' });
	const NOTE_SOURCES = Object.freeze({ ios: 'ios-device', android: 'android-device' });

	// Product names offered as suggestions; a suggestion fills the name only.
	const SUGGESTIONS = Object.freeze({
		browsers: Object.freeze(['Chrome', 'Edge', 'Firefox', 'Safari']),
		at: Object.freeze(['JAWS', 'NVDA', 'Narrator', 'VoiceOver on macOS', 'VoiceOver on iOS', 'TalkBack']),
		tools: Object.freeze(['axe DevTools', 'WAVE', 'Lighthouse', 'ARC Toolkit']),
		devices: Object.freeze(['iPhone', 'iPad', 'Pixel', 'Galaxy']),
		mobileBrowsers: Object.freeze(['Safari on iOS', 'Chrome on Android', 'Samsung Internet']),
	});

	// The automated tools the flat automatedTools list names by a key of its
	// own; every other tool travels as 'Other' with its name in
	// automatedToolOther, as the tool picker has always stored it.
	const TOOL_KEYS = Object.freeze([
		Object.freeze({ key: 'axe', name: 'axe DevTools', aliases: Object.freeze(['axe', 'axe devtools']) }),
		Object.freeze({ key: 'WAVE', name: 'WAVE', aliases: Object.freeze(['wave']) }),
	]);

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	function clean(value) {
		return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
	}

	function fold(value) {
		return clean(value).toLowerCase();
	}

	function list(value) {
		return Array.isArray(value) ? value : [];
	}

	function empty() {
		return { browsers: [], at: [], tools: [], devices: [], notes: [] };
	}

	function copyOf(env) {
		const source = normalise(env);
		return {
			browsers: source.browsers.map(entry => Object.assign({}, entry)),
			at: source.at.map(entry => Object.assign({}, entry, { browsers: entry.browsers.slice() })),
			tools: source.tools.map(entry => Object.assign({}, entry, { browsers: entry.browsers.slice() })),
			devices: source.devices.map(entry => Object.assign({}, entry)),
			notes: source.notes.map(entry => Object.assign({}, entry)),
		};
	}

	/** A well-formed record from whatever is stored: unnamed entries and
	   repeated ids are dropped, and browser links point only at listed
	   browsers. */
	function normalise(value) {
		const source = isObject(value) ? value : {};
		const seen = new Set();
		const keep = entry => {
			if (!isObject(entry) || !clean(entry.id) || seen.has(clean(entry.id))) return false;
			seen.add(clean(entry.id));
			return true;
		};
		const browsers = list(source.browsers).filter(entry => keep(entry) && clean(entry.name))
			.map(entry => ({ id: clean(entry.id), name: clean(entry.name), version: clean(entry.version) }));
		const browserIds = new Set(browsers.map(entry => entry.id));
		const linked = group => list(source[group]).filter(entry => keep(entry) && clean(entry.name))
			.map(entry => ({
				id: clean(entry.id),
				name: clean(entry.name),
				version: clean(entry.version),
				browsers: list(entry.browsers).map(clean).filter((id, index, all) => browserIds.has(id) && all.indexOf(id) === index),
			}));
		const devices = list(source.devices).filter(entry => keep(entry) && clean(entry.name))
			.map(entry => {
				const kind = entry.kind === 'emulated' ? 'emulated' : 'native';
				const browser = clean(entry.browser);
				return {
					id: clean(entry.id),
					name: clean(entry.name),
					...(clean(entry.version) ? { version: clean(entry.version) } : {}),
					kind,
					browser: kind === 'emulated' && browserIds.has(browser) ? browser : '',
					mobileBrowser: kind === 'native' ? clean(entry.mobileBrowser) : '',
				};
			});
		const notes = list(source.notes).filter(entry => keep(entry) && clean(entry.text) && NOTE_SOURCES[entry.source])
			.map(entry => ({ id: clean(entry.id), source: entry.source, text: clean(entry.text) }));
		return { browsers, at: linked('at'), tools: linked('tools'), devices, notes };
	}

	function entryCount(env) {
		const source = normalise(env);
		return GROUPS.reduce((total, group) => total + source[group].length, 0) + source.notes.length;
	}

	function hasEntries(env) {
		return entryCount(env) > 0;
	}

	// Ids are the group's letter and the next number, so they stay short and
	// a test can name them.
	function nextId(env, group) {
		const prefix = ID_PREFIX[group];
		let highest = 0;
		GROUPS.concat('notes').forEach(name => list(env[name]).forEach(entry => {
			const match = String(entry.id || '').match(/^([a-z])(\d+)$/);
			if (match && match[1] === prefix) highest = Math.max(highest, Number(match[2]));
		}));
		return `${prefix}${highest + 1}`;
	}

	function findById(env, group, id) {
		return list(normalise(env)[group]).find(entry => entry.id === id) || null;
	}

	function findByName(env, group, name, exceptId) {
		const wanted = fold(name);
		if (!wanted) return null;
		return list(normalise(env)[group]).find(entry => fold(entry.name) === wanted && entry.id !== exceptId) || null;
	}

	/** "Chrome 131", "VoiceOver on macOS": the name with its version. */
	function entryLabel(entry) {
		if (!isObject(entry)) return '';
		return [clean(entry.name), clean(entry.version)].filter(Boolean).join(' ');
	}

	function fieldsFor(group, fields, env) {
		const source = isObject(fields) ? fields : {};
		const browserIds = new Set(env.browsers.map(entry => entry.id));
		if (group === 'browsers') return { name: clean(source.name), version: clean(source.version) };
		if (LINKED.includes(group)) {
			return {
				name: clean(source.name),
				version: clean(source.version),
				browsers: list(source.browsers).map(clean).filter((id, index, all) => browserIds.has(id) && all.indexOf(id) === index),
			};
		}
		const kind = source.kind === 'emulated' ? 'emulated' : 'native';
		return {
			name: clean(source.name),
			version: clean(source.version),
			kind,
			browser: kind === 'emulated' && browserIds.has(clean(source.browser)) ? clean(source.browser) : '',
			mobileBrowser: kind === 'native' ? clean(source.mobileBrowser) : '',
		};
	}

	/** Add an entry: { env, entry } or { error: 'name' | 'duplicate', entry? }
	   naming the entry already listed under that name. */
	function add(env, group, fields) {
		if (!GROUPS.includes(group)) throw new Error(`Unknown environment group: ${group}`);
		const next = copyOf(env);
		const values = fieldsFor(group, fields, next);
		if (!values.name) return { error: 'name' };
		const listed = findByName(next, group, values.name);
		if (listed) return { error: 'duplicate', entry: listed };
		const entry = Object.assign({ id: nextId(next, group) }, values);
		next[group].push(entry);
		return { env: next, entry };
	}

	/** Change an entry's fields, keeping its id and place. */
	function update(env, group, id, fields) {
		const next = copyOf(env);
		const index = list(next[group]).findIndex(entry => entry.id === id);
		if (index < 0) return { error: 'missing' };
		const values = fieldsFor(group, Object.assign({}, next[group][index], fields), next);
		if (!values.name) return { error: 'name' };
		const listed = findByName(next, group, values.name, id);
		if (listed) return { error: 'duplicate', entry: listed };
		next[group][index] = Object.assign({ id }, values);
		return { env: next, entry: next[group][index] };
	}

	/** Delete an entry. Deleting a browser takes it out of every entry that
	   listed it; `orphans` are the entries it leaves with no browser at all,
	   each { group, entry }. The caller keeps the env it passed in as the
	   undo. */
	function remove(env, group, id) {
		const next = copyOf(env);
		const pool = list(next[group]);
		const index = pool.findIndex(entry => entry.id === id);
		if (index < 0) return { error: 'missing' };
		const [entry] = pool.splice(index, 1);
		const orphans = [];
		if (group === 'browsers') {
			LINKED.forEach(name => next[name].forEach(item => {
				if (!item.browsers.includes(id)) return;
				item.browsers = item.browsers.filter(browserId => browserId !== id);
				if (!item.browsers.length) orphans.push({ group: name, entry: item });
			}));
			next.devices.forEach(device => {
				if (device.kind !== 'emulated' || device.browser !== id) return;
				device.browser = '';
				orphans.push({ group: 'devices', entry: device });
			});
		}
		return { env: next, entry, orphans };
	}

	/** Whether an entry needs a browser it does not have: assistive
	   technology and tools always run in one, and an emulated device in a
	   desktop browser. */
	function needsBrowser(group, entry) {
		if (!isObject(entry)) return false;
		if (LINKED.includes(group)) return !list(entry.browsers).length;
		if (group === 'devices') return entry.kind === 'emulated' && !clean(entry.browser);
		return false;
	}

	function browserNames(env, ids) {
		const source = normalise(env);
		return list(ids).map(id => source.browsers.find(entry => entry.id === id)).filter(Boolean).map(entry => entry.name);
	}

	/** The names of the entries used in one browser, in group order: the
	   other direction of each entry's browser list. */
	function usedWith(env, browserId) {
		const source = normalise(env);
		const names = [];
		LINKED.forEach(group => source[group].forEach(entry => {
			if (entry.browsers.includes(browserId)) names.push(entry.name);
		}));
		source.devices.forEach(device => {
			if (device.kind === 'emulated' && device.browser === browserId) names.push(device.name);
		});
		return names;
	}

	/** The phone platform a device belongs to, read from its name and its
	   mobile browser: 'ios', 'android' or ''. */
	function platformOf(device) {
		if (!isObject(device)) return '';
		const text = `${clean(device.name)} ${clean(device.mobileBrowser)}`.toLowerCase();
		if (/\b(iphone|ipad|ipod|ios)\b/.test(text)) return 'ios';
		if (/\b(android|pixel|galaxy|samsung|oneplus|xiaomi|moto|nokia)\b/.test(text)) return 'android';
		return '';
	}

	/** The browser this page runs in, from a user-agent string: { name,
	   version } with the major version, or null. Edge and Opera carry
	   Chrome's token too, so they are read first. */
	function currentBrowser(userAgent) {
		const ua = String(userAgent || '');
		let match = ua.match(/\bEdg\/(\d+)/);
		if (match) return { name: 'Edge', version: match[1] };
		if (/\bOPR\//.test(ua)) return null;
		match = ua.match(/\bFirefox\/(\d+)/);
		if (match) return { name: 'Firefox', version: match[1] };
		match = ua.match(/\b(?:Chrome|CriOS)\/(\d+)/);
		if (match) return { name: 'Chrome', version: match[1] };
		match = ua.match(/\bVersion\/(\d+)(?:\.\d+)*.*\bSafari\//);
		if (match) return { name: 'Safari', version: match[1] };
		return null;
	}

	/** The suggestions a group offers: [{ name, version, current, listed }].
	   Only the browser the page runs in comes with a version, and it leads. */
	function suggestions(env, group, userAgent) {
		const source = normalise(env);
		const names = (SUGGESTIONS[group] || []).slice();
		const current = group === 'browsers' ? currentBrowser(userAgent) : null;
		if (current) {
			const at = names.indexOf(current.name);
			if (at >= 0) names.splice(at, 1);
			names.unshift(current.name);
		}
		const pool = group === 'mobileBrowsers' ? [] : source[group];
		return names.map(name => ({
			name,
			version: current && current.name === name ? current.version : '',
			current: !!(current && current.name === name),
			listed: pool.some(entry => fold(entry.name) === fold(name)),
		}));
	}

	// "NVDA 2024.4 with Chrome and Firefox" → name, version and the browsers
	// named after "with", when every one of them is a listed browser.
	// Anything else stays the name as typed.
	function parseAssistiveTech(text, browsers) {
		let head = clean(text);
		let ids = [];
		const at = head.toLowerCase().lastIndexOf(' with ');
		if (at > 0) {
			const tail = head.slice(at + 6).split(/\s*(?:,|\band\b|&)\s*/i).map(clean).filter(Boolean);
			const matched = tail.map(name => list(browsers).find(entry => fold(entry.name) === fold(name)));
			if (tail.length && matched.every(Boolean)) {
				head = clean(head.slice(0, at));
				ids = matched.map(entry => entry.id).filter((id, index, all) => all.indexOf(id) === index);
			}
		}
		const version = head.match(/^(.*\S)\s+(\d[\w.-]*)$/);
		return version
			? { name: version[1], version: version[2], browsers: ids }
			: { name: head, version: '', browsers: ids };
	}

	function toolKeyOf(name) {
		const wanted = fold(name);
		const record = TOOL_KEYS.find(item => item.aliases.includes(wanted));
		return record ? record.key : '';
	}

	function splitNames(text) {
		return clean(text).split(/\s*,\s*/).map(clean).filter(Boolean);
	}

	// The tool names the flat fields carry, in their order.
	function legacyToolNames(pd) {
		const names = [];
		list(pd.automatedTools).forEach(key => {
			if (key === 'Other') splitNames(pd.automatedToolOther).forEach(name => names.push(name));
			else {
				const record = TOOL_KEYS.find(item => item.key === key);
				names.push(record ? record.name : clean(key));
			}
		});
		return names.filter((name, index, all) => name && all.findIndex(other => fold(other) === fold(name)) === index);
	}

	function legacyBrowsers(pd) {
		const versions = isObject(pd.browserVersions) ? pd.browserVersions : {};
		return list(pd.browsers).map(clean).filter(Boolean)
			.filter((name, index, all) => all.findIndex(other => fold(other) === fold(name)) === index)
			.map(name => ({ name, version: clean(versions[name]) }));
	}

	/** The record for an audit stored before it existed, from its flat
	   fields: browsers with their versions, each assistive technology as
	   typed (split into name, version and browsers where it reads that
	   way), each tool, and the iOS and Android text kept as notes. */
	function fromLegacy(details) {
		const pd = isObject(details) ? details : {};
		let env = empty();
		legacyBrowsers(pd).forEach(item => { env = add(env, 'browsers', item).env || env; });
		list(pd.assistiveTech).map(clean).filter(Boolean).forEach(text => {
			const result = add(env, 'at', parseAssistiveTech(text, env.browsers));
			if (result.env) env = result.env;
		});
		legacyToolNames(pd).forEach(name => {
			const result = add(env, 'tools', { name });
			if (result.env) env = result.env;
		});
		Object.keys(NOTE_SOURCES).forEach(source => {
			const text = clean(pd[NOTE_SOURCES[source]]);
			if (text) env.notes.push({ id: nextId(env, 'notes'), source, text });
		});
		return env;
	}

	function devicePhrase(env, device, words) {
		const label = entryLabel(device);
		if (device.kind === 'emulated') {
			const browser = browserNames(env, [device.browser])[0];
			return browser ? `${label} ${words.emulatedIn} ${browser}` : `${label} (${words.emulated})`;
		}
		return device.mobileBrowser ? `${label} ${words.with} ${device.mobileBrowser}` : label;
	}

	const PLAIN_WORDS = Object.freeze({ with: 'with', emulatedIn: 'emulated in', emulated: 'emulated', ios: 'iOS', android: 'Android' });

	function phoneText(env, platform) {
		const source = normalise(env);
		const parts = source.devices.filter(device => platformOf(device) === platform).map(device => devicePhrase(source, device, PLAIN_WORDS));
		source.notes.filter(note => note.source === platform).forEach(note => parts.push(note.text));
		return parts.join(', ');
	}

	/** One record per tool entry: the key a finding and a no-error
	   confirmation are stored under ('axe' and 'WAVE' by their own key,
	   every other tool by its name), and the entry's name with its version
	   as the label. */
	function toolRecords(env) {
		return normalise(env).tools.map(tool => ({
			id: tool.id,
			key: toolKeyOf(tool.name) || tool.name,
			name: tool.name,
			version: tool.version,
			label: entryLabel(tool),
		}));
	}

	/** The flat fields, derived from the record. */
	function legacyFields(env) {
		const source = normalise(env);
		const automatedTools = [];
		const others = [];
		source.tools.forEach(tool => {
			const key = toolKeyOf(tool.name);
			if (key) {
				if (!automatedTools.includes(key)) automatedTools.push(key);
				return;
			}
			if (!automatedTools.includes('Other')) automatedTools.push('Other');
			others.push(tool.name);
		});
		const browserVersions = {};
		source.browsers.forEach(browser => { if (browser.version) browserVersions[browser.name] = browser.version; });
		return {
			browsers: source.browsers.map(browser => browser.name),
			browserVersions,
			assistiveTech: source.at.map(entry => entry.name),
			automatedTools,
			automatedToolOther: others.join(', '),
			'ios-device': phoneText(source, 'ios'),
			'android-device': phoneText(source, 'android'),
		};
	}

	// Reorder a group to follow the order the flat list names its entries in;
	// entries the list does not name keep their place after them.
	function orderBy(entries, names) {
		const rank = entry => {
			const at = names.findIndex(name => fold(name) === fold(entry.name));
			return at < 0 ? names.length : at;
		};
		return entries.map((entry, index) => ({ entry, index })).sort((a, b) => rank(a.entry) - rank(b.entry) || a.index - b.index).map(item => item.entry);
	}

	/** Fold flat fields written elsewhere into the record: an entry the flat
	   fields add is added, one they no longer name is deleted, a browser
	   takes the version they hold, and the iOS and Android text becomes a
	   note when it is not what the devices already say. Returns { env,
	   changed }; a record that already matches comes back unchanged. */
	function reconcile(env, details) {
		const pd = isObject(details) ? details : {};
		const before = JSON.stringify(normalise(env));
		let next = copyOf(env);

		const browsers = legacyBrowsers(pd);
		next.browsers.slice().forEach(entry => {
			if (!browsers.some(item => fold(item.name) === fold(entry.name))) next = remove(next, 'browsers', entry.id).env;
		});
		browsers.forEach(item => {
			const listed = findByName(next, 'browsers', item.name);
			if (!listed) next = add(next, 'browsers', item).env;
			else if (listed.version !== item.version) next = update(next, 'browsers', listed.id, { version: item.version }).env;
		});
		next.browsers = orderBy(next.browsers, browsers.map(item => item.name));

		// A name the table holds as typed, "NVDA 2024" say, is matched before
		// it is split, so the entry keeps its browsers.
		const atItems = list(pd.assistiveTech).map(clean).filter(Boolean)
			.map(text => (findByName(next, 'at', text) ? { name: text, version: '', browsers: [] } : parseAssistiveTech(text, next.browsers)));
		next.at.slice().forEach(entry => {
			if (!atItems.some(item => fold(item.name) === fold(entry.name))) next = remove(next, 'at', entry.id).env;
		});
		atItems.forEach(item => {
			if (!findByName(next, 'at', item.name)) {
				const result = add(next, 'at', item);
				if (result.env) next = result.env;
			}
		});
		next.at = orderBy(next.at, atItems.map(item => item.name));

		const toolNames = legacyToolNames(pd);
		next.tools.slice().forEach(entry => {
			if (!toolNames.some(name => fold(name) === fold(entry.name) || (toolKeyOf(name) && toolKeyOf(name) === toolKeyOf(entry.name)))) next = remove(next, 'tools', entry.id).env;
		});
		toolNames.forEach(name => {
			const key = toolKeyOf(name);
			const listed = next.tools.find(entry => fold(entry.name) === fold(name) || (key && toolKeyOf(entry.name) === key));
			if (!listed) next = add(next, 'tools', { name }).env;
		});
		next.tools = orderBy(next.tools, toolNames);

		// A cleared iOS or Android field clears its note; the devices stay.
		Object.keys(NOTE_SOURCES).forEach(source => {
			const text = clean(pd[NOTE_SOURCES[source]]);
			if (text && text === phoneText(next, source)) return;
			const devicesOnly = phoneText(Object.assign({}, next, { notes: [] }), source);
			next.notes = next.notes.filter(note => note.source !== source);
			if (!text || text === devicesOnly) return;
			const rest = devicesOnly && text.startsWith(`${devicesOnly}, `) ? clean(text.slice(devicesOnly.length + 2)) : text;
			next.notes.push({ id: nextId(next, 'notes'), source, text: rest });
		});

		const normalised = normalise(next);
		return { env: normalised, changed: JSON.stringify(normalised) !== before };
	}

	/** The lines the report lists, one per group that has entries:
	   [{ group, label, items, text }]. `words` carries the labels and the
	   joining words: { labels: { browsers, at, tools, devices },
	   with, emulatedIn, emulated, ios, android, join(list), and
	   optionally note(text), which tidies a note's text for print. */
	function reportVersion(value, mode) {
		const version = clean(value);
		if (mode === 'none') return '';
		return mode === 'main' ? version.match(/^v?\d+/i)?.[0] || version : version;
	}

	function assistiveVersionMode(name, presentation) {
		if (/\bbraille\b/i.test(name)) return presentation.brailleVersions;
		if (/^(?:JAWS|NVDA|Narrator|VoiceOver|TalkBack|Orca)\b|\bscreen reader\b/i.test(name)) return presentation.screenReaderVersions;
		return 'full';
	}

	function reportLines(env, words) {
		const w = Object.assign({}, PLAIN_WORDS, { join: utils.joinWords, labels: {} }, words || {});
		const source = normalise(env);
		const join = typeof w.join === 'function' ? w.join : utils.joinWords;
		const presentation = w.presentation || {};
		const withBrowsers = (entry, word) => {
			const names = browserNames(source, entry.browsers);
			return names.length ? `${entryLabel(entry)} ${word} ${join(names)}` : entryLabel(entry);
		};
		const groups = {
			browsers: source.browsers.map(entry => entryLabel({ ...entry, version: reportVersion(entry.version, presentation.browserVersions) })),
			at: source.at.map(entry => withBrowsers({ ...entry, version: reportVersion(entry.version, assistiveVersionMode(entry.name, presentation)) }, w.with)),
			tools: source.tools.map(entry => withBrowsers(entry, w.with)),
			devices: source.devices.map(device => devicePhrase(source, device, w))
				.concat(source.notes.map(note => `${w[note.source]} (${(typeof w.note === 'function' && w.note(note.text)) || note.text})`)),
		};
		return GROUPS.filter(group => groups[group].length).map(group => {
			const label = (w.labels && w.labels[group]) || group;
			return { group, label, items: groups[group], text: `${label}: ${groups[group].join(', ')}` };
		});
	}

	return Object.freeze({
		GROUPS,
		LINKED,
		NOTE_SOURCES,
		SUGGESTIONS,
		empty,
		normalise,
		hasEntries,
		entryCount,
		findById,
		findByName,
		entryLabel,
		add,
		update,
		remove,
		needsBrowser,
		browserNames,
		usedWith,
		platformOf,
		currentBrowser,
		suggestions,
		parseAssistiveTech,
		fromLegacy,
		toolKeyOf,
		toolRecords,
		legacyFields,
		reconcile,
		reportLines,
		reportVersion,
		assistiveVersionMode,
	});
}));
