/* Read pasted sample pages as text. Address matching comes from workbench-evidence.js.
   Available as WorkbenchSamplePageList in the browser and as a Node module. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-evidence.js'));
	} else {
		root.WorkbenchSamplePageList = factory(root.WorkbenchEvidence);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchEvidence) {
	'use strict';

	if (!WorkbenchEvidence) {
		throw new Error('workbench-sample-page-list.js needs workbench-evidence.js loaded first');
	}

	const normaliseImportUrl = WorkbenchEvidence.normaliseImportUrl;

	const DEFAULT_LIMIT = 200;

	const LIST_MARKER = /^(?:[-*+•–]|\d+[.)])\s+/;
	const NAME_FIELDS = ['name', 'title', 'page', 'label', 'page name', 'page title'];
	const ADDRESS_FIELDS = ['url', 'href', 'link', 'address', 'loc', 'page url', 'page address'];
	const MARKDOWN_LINK = /\[([^\[\]]*)\]\(([^\s[)]+)\)/g;
	const QUOTED_CELL = /^"((?:[^"]|"")*)"$/;
	const NAME_SEPARATOR = /(?: [-–]| =>|:)$/;
	const BARE_ADDRESS = /^(localhost|(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9-]+\.)+[a-z]{2,})(:\d+)?([/?#]\S*)?$/i;
	const LOCAL_HOST = /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3})$/i;
	const FILE_EXTENSION = /\.(?:html?|php|aspx?|jsp)$/i;
	const COMMA_FILENAME = /^[^/:?#]+\.(?:html?|php|aspx?|jsp|pdf|csv|txt|js|xml|json)(?:[?#]|$)/i;
	const WRAPPERS = [['<', '>'], ['(', ')'], ['"', '"'], ['\'', '\'']];

	function stripTrailingMarks(text) {
		let end = text.length;
		while (end && '.,;'.includes(text[end - 1])) end -= 1;
		return text.slice(0, end);
	}

	// Trailing marks go before and after the wrapper, so both "<address>." and
	// "(address.)" give the bare address.
	function cleanToken(token) {
		let text = stripTrailingMarks(token);
		const wrapper = WRAPPERS.find(pair => text.length >= 2 && text[0] === pair[0] && text[text.length - 1] === pair[1]);
		if (wrapper) text = text.slice(1, -1);
		return stripTrailingMarks(text);
	}

	// A quote opens a cell only at its start, so an inch mark inside a name
	// ("15" monitor") never swallows the separators after it.
	function splitCells(line, separators) {
		const cells = [];
		let start = 0;
		let inQuote = false;
		let atStart = true;
		for (let i = 0; i <= line.length; i += 1) {
			const ch = line[i];
			if (ch === undefined || (!inQuote && separators.includes(ch))) {
				const raw = line.slice(start, i).trim();
				const match = QUOTED_CELL.exec(raw);
				cells.push({ text: match ? match[1].replace(/""/g, '"').trim() : raw, quoted: !!match,
					separator: ch, spaceAfter: /\s/.test(line[i + 1] || '') });
				start = i + 1;
				atStart = true;
			} else if (inQuote && ch === '"') {
				if (line[i + 1] === '"') i += 1;
				else inQuote = false;
			} else if (atStart && ch === '"') {
				inQuote = true;
				atStart = false;
			} else if (!/\s/.test(ch)) {
				atStart = false;
			}
		}
		return cells;
	}

	// The address a token stands for, or '' when it is text.
	function addressOf(token, alone) {
		if (!token || /\s/.test(token)) return '';
		if (/^https?:\/\//i.test(token)) {
			try {
				return new URL(token).hostname ? token : '';
			} catch (error) {
				return '';
			}
		}
		const match = BARE_ADDRESS.exec(token);
		if (!match) return '';
		// A bare "Node.js" in a sentence is a name, not a site: without a
		// scheme, "www." or a path the token must be all the line holds.
		if (!(/^www\./i.test(token) || match[3] || alone)) return '';
		const url = (LOCAL_HOST.test(match[1]) ? 'http://' : 'https://') + token;
		try {
			return new URL(url).hostname ? url : '';
		} catch (error) {
			return '';
		}
	}

	function nameFromAddress(url) {
		let parsed;
		try {
			parsed = new URL(url);
		} catch (error) {
			return '';
		}
		const segments = parsed.pathname.split('/').filter(Boolean);
		let name = segments.length ? segments[segments.length - 1] : '';
		try {
			name = decodeURIComponent(name);
		} catch (error) {
			// An invalid escape keeps the raw segment.
		}
		name = name.replace(FILE_EXTENSION, '').replace(/[-_+]/g, ' ').replace(/ +/g, ' ').trim();
		if (!name) return parsed.hostname.replace(/^www\./i, '');
		return name.charAt(0).toUpperCase() + name.slice(1);
	}

	function fieldValue(value) {
		return typeof value === 'string' ? value.trim() : '';
	}

	function fieldAddress(value) {
		const text = fieldValue(value);
		return addressOf(text, true) || addressOf(cleanToken(text), true);
	}

	// Unquoted commas without spaces remain part of a URL unless the next cell
	// is another address. A filename such as b.html is a plausible path suffix.
	function joinUrlCommas(cells) {
		const joined = [];
		for (let i = 0; i < cells.length; i += 1) {
			const cell = cells[i];
			const tail = cell.text.split(/\s+/).pop();
			const parts = [cell.text];
			if (!cell.quoted && cell.separator === ',' && addressOf(cleanToken(tail), false)) {
				while (cells[i].separator === ',' && !cells[i].spaceAfter && cells[i + 1] && !cells[i + 1].quoted) {
					const next = cells[i + 1].text.split(/\s+/)[0];
					if (!next || (addressOf(cleanToken(next), true) && !COMMA_FILENAME.test(next))) break;
					i += 1;
					parts.push(cells[i].text);
				}
			}
			joined.push({ text: parts.join(','), quoted: cell.quoted });
		}
		return joined;
	}

	function readPlainCells(cells) {
		const present = cells.filter(cell => cell.text);
		const addresses = present.flatMap(cell => (cell.quoted ? [cell.text] : cell.text.split(/\s+/)))
			.map(text => addressOf(cleanToken(text), true));
		if (addresses.every(Boolean)) return addresses.map(url => ({ name: '', url }));

		const entries = [];
		let pending = [];
		const hasId = present.length > 1 && /^\d+$/.test(present[0].text);
		for (const cell of hasId ? present.slice(1) : present) {
			let words = [];
			const parts = cell.quoted ? [cell.text] : cell.text.split(/\s+/);
			for (const text of parts.map(cleanToken).filter(Boolean)) {
				const url = addressOf(text, false);
				if (url) {
					if (words.length) pending.push(words.join(' ').replace(NAME_SEPARATOR, '').trim());
					entries.push({ name: pending.join(', '), url });
					pending = [];
					words = [];
				} else {
					words.push(text);
				}
			}
			if (words.length) pending.push(words.join(' '));
		}
		if (pending.length) {
			const name = pending.join(', ');
			const last = entries[entries.length - 1];
			if (last && !last.name) last.name = name;
			else if (!last) entries.push({ name: hasId ? present[0].text + ', ' + name : name, url: '' });
		}
		return entries;
	}

	function readPlainLine(line) {
		const links = [];
		const rest = line.replace(MARKDOWN_LINK, (whole, name, target) => {
			const url = fieldAddress(target);
			if (!url) return whole;
			links.push({ name: name.trim(), url });
			return ' ';
		});
		return links.concat(readPlainCells(joinUrlCommas(splitCells(rest, '\t,;'))));
	}

	function readPlain(lines) {
		const rows = lines.map(line => readPlainLine(line.trim().replace(LIST_MARKER, '').trim()));
		const alternating = rows.length > 1 && rows.length % 2 === 0 && rows.every((row, i) =>
			row.length === 1 && (i % 2 ? row[0].url && !row[0].name : !row[0].url));
		if (!alternating) return rows.flat();
		return rows.filter((row, i) => i % 2 === 0).map(([page], i) => ({ name: page.name, url: rows[i * 2 + 1][0].url }));
	}

	function tableCells(line, separator) {
		const row = separator === '|' ? line.trim().replace(/^\|/, '').replace(/\|$/, '') : line;
		return splitCells(row, separator);
	}

	function tableHeader(cells) {
		const fields = cells.map(cell => cell.text.toLowerCase());
		const name = fields.findIndex(field => NAME_FIELDS.includes(field));
		const address = fields.findIndex(field => ADDRESS_FIELDS.includes(field));
		if (address !== -1 || (name !== -1 && fields.every(field => !field || NAME_FIELDS.includes(field)))) return { name, address };
		return null;
	}

	function markdownRule(line) {
		return line && line.includes('|') && tableCells(line, '|').every(cell => /^:?-{3,}:?$/.test(cell.text));
	}

	function readTable(lines, separator, header, skip) {
		const body = lines.slice(skip);
		const rows = [];
		if (separator === '|') {
			for (const line of body) rows.push(tableCells(line, separator));
		} else {
			let row = [];
			for (const cell of splitCells(body.join('\n'), separator + '\n')) {
				row.push(cell);
				if (cell.separator === '\n' || cell.separator === undefined) {
					rows.push(row);
					row = [];
				}
			}
		}
		return rows.flatMap(cells => {
			if (!header || header.address < 0) return readPlainCells(cells);
			const target = cells[header.address]?.text || '';
			const link = /^\[([^\[\]]*)\]\(([^\s[)]+)\)$/.exec(target);
			const name = cells[header.name]?.text || link?.[1].trim() || '';
			const url = fieldAddress(link ? link[2] : target);
			return name || url ? [{ name, url }] : [];
		});
	}

	function parseJson(text) {
		try {
			return JSON.parse(text);
		} catch (error) {
			// Quoted strings may themselves contain commas before brackets.
			const withoutTrailing = text.replace(/"(?:[^"\\]|\\[\s\S])*(?:"|$)|,(?=\s*[}\]])/g,
				token => token === ',' ? '' : token);
			try {
				return JSON.parse(withoutTrailing);
			} catch (error) {
				return undefined;
			}
		}
	}

	function readJsonValues(values) {
		const entries = [];
		const pending = values.map(value => ({ value })).reverse();
		while (pending.length) {
			const { value, page } = pending.pop();
			if (page) entries.push(page);
			else if (typeof value === 'string') {
				const url = fieldAddress(value);
				if (url) entries.push({ name: '', url });
				else for (const entry of readPlainLine(value)) entries.push(entry);
			}
			else if (Array.isArray(value)) {
				for (let i = value.length - 1; i >= 0; i -= 1) pending.push({ value: value[i] });
			} else if (value && typeof value === 'object') {
				const pairs = Object.entries(value);
				const nameField = pairs.findIndex(([key, val]) => NAME_FIELDS.includes(key.toLowerCase()) && fieldValue(val));
				const addressField = pairs.findIndex(([key, val]) => ADDRESS_FIELDS.includes(key.toLowerCase()) && typeof val === 'string');
				if (addressField >= 0) {
					const url = fieldAddress(pairs[addressField][1]);
					const name = nameField < 0 ? '' : pairs[nameField][1].trim();
					if (name || url) entries.push({ name, url });
				}
				for (let i = pairs.length - 1; i >= 0; i -= 1) {
					if (addressField >= 0 && (i === nameField || i === addressField)) continue;
					const [key, val] = pairs[i];
					if (val && typeof val === 'object') pending.push({ value: val });
					else if (fieldValue(val)) {
						const keyUrl = fieldAddress(key);
						const valUrl = fieldAddress(val);
						if (keyUrl || valUrl) {
							pending.push({ page: keyUrl ? { name: val.trim(), url: keyUrl } : { name: key.trim(), url: valUrl } });
						}
					}
				}
			}
		}
		return entries;
	}

	function readJson(text, lines) {
		const value = parseJson(text);
		if (value !== undefined) return readJsonValues([value]);
		if (lines.length > 1 && lines.every(line => line.trimStart().startsWith('{'))) {
			const records = lines.map(parseJson);
			if (records.every(value => value !== undefined)) return readJsonValues(records);
		}
		const candidates = text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[^\s"'<>[\]{}]+/g);
		const entries = [];
		for (const [token] of candidates) {
			const value = token.startsWith('"') ? parseJson(token) : cleanToken(token.replace(/^:/, ''));
			const url = fieldAddress(value);
			if (url) entries.push({ name: '', url });
		}
		return entries;
	}

	const ENTITIES = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '\u2014',
		lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', euro: '€', trade: '™' });
	const LATIN_ENTITIES = new Map((
		'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr ' +
		'deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
		'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ' +
		'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
		'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml ' +
		'eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
	).split(' ').map((name, i) => [name, String.fromCharCode(0xA0 + i)]));

	function decodeEntities(text) {
		return text.replace(/&(#x[\da-f]+|#\d+|[a-z][\da-z]*);/gi, (entity, key) => {
			if (key[0] !== '#') return Object.hasOwn(ENTITIES, key) ? ENTITIES[key] : LATIN_ENTITIES.get(key) ?? entity;
			const hex = key[1].toLowerCase() === 'x';
			const code = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
			return code > 0 && code <= 0x10FFFF && (code < 0xD800 || code > 0xDFFF) ? String.fromCodePoint(code) : '\uFFFD';
		});
	}

	function hrefOf(attributes) {
		const fields = attributes.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g);
		for (const [, key, double, single, unquoted] of fields) {
			if (key.toLowerCase() === 'href') return fieldAddress(decodeEntities(double ?? single ?? unquoted ?? ''));
		}
		return '';
	}

	function readMarkup(text) {
		const tags = /<!--|<!\[CDATA\[|<\/?([a-z][\w:.-]*)(?=[\s/>])/gi;
		const entries = [];
		let capture;
		let hidden;
		let start = 0;
		for (let match; (match = tags.exec(text));) {
			if (capture && !hidden) capture.parts.push(decodeEntities(text.slice(start, match.index)));
			let end = tags.lastIndex;
			if (!match[1]) {
				const cdata = match[0] !== '<!--';
				const close = text.indexOf(cdata ? ']]>' : '-->', end);
				if (cdata && capture && !hidden && close >= 0) capture.parts.push(text.slice(end, close));
				end = close < 0 ? text.length : close + 3;
				start = tags.lastIndex = end;
				continue;
			}
			let quote = '';
			for (; end < text.length; end += 1) {
				const char = text[end];
				if (quote) {
					if (char === quote) quote = '';
				} else if (char === '"' || char === "'") quote = char;
				else if (char === '<' || char === '>') break;
			}
			start = tags.lastIndex = text[end] === '>' ? end + 1 : end;
			if (text[end] !== '>') continue;

			const tag = match[1].toLowerCase().split(':').pop();
			const closing = match[0][1] === '/';
			if (hidden) {
				if (closing && tag === hidden) hidden = '';
			} else if (!closing && (tag === 'script' || tag === 'style')) {
				hidden = tag;
			} else if (tag === 'a' || tag === 'loc') {
				if (!closing) {
					const attrs = text.slice(match.index + match[0].length, end);
					capture = { tag, parts: [], url: tag === 'a' ? hrefOf(attrs) : '' };
				} else if (capture?.tag === tag) {
					const content = capture.parts.join('').replace(/\s+/g, ' ').trim();
					const url = tag === 'loc' ? fieldAddress(content) : capture.url;
					if (url) entries.push({ name: tag === 'a' ? content : '', url });
					capture = undefined;
				}
			}
		}
		return entries;
	}

	function readYaml(lines) {
		const pages = [];
		let page;
		for (const line of lines) {
			const item = line.startsWith('- ');
			if (item) {
				page = { name: '', url: '' };
				pages.push(page);
			}
			const field = /^([\w ]+):\s+(.+)$/.exec(item ? line.slice(2) : line);
			if (!page || !field) continue;
			const key = field[1].trim().toLowerCase();
			const value = field[2].trim().replace(/^(['"])(.*)\1$/, '$2');
			if (NAME_FIELDS.includes(key)) page.name = value;
			if (ADDRESS_FIELDS.includes(key)) page.url = fieldAddress(value);
		}
		return pages.filter(page => page.name || page.url);
	}

	function readPaste(text) {
		const rawLines = text.split(/\r\n|\n|\r/);
		const start = rawLines.findIndex(line => line.trim());
		if (start === -1) return [];
		const lines = rawLines.slice(start).filter(line => line.trim());
		const first = lines[0].trim();
		const startsJson = /^(?:\{|\[\s*(?:[\[{"'\]]|-?\d|null\b|true\b|false\b)|"[^"]*"$)/.test(first) || first === '[';
		if (startsJson && !/^\[[^\[\]]*\]\([^\s[)]+\)/.test(first)) return readJson(text, lines);
		if (/<(?:a|(?:[\w.-]+:)?loc)(?=[\s/>])/i.test(text)) return readMarkup(text);
		const yamlField = /^- ([\w ]+):\s/.exec(first)?.[1].trim().toLowerCase();
		if (NAME_FIELDS.includes(yamlField) || ADDRESS_FIELDS.includes(yamlField)) return readYaml(lines.map(line => line.trim()));
		if (markdownRule(lines[1])) return readTable(lines, '|', tableHeader(tableCells(first, '|')), 2);
		for (const separator of ['\t', '|', ';', ',']) {
			const cells = tableCells(lines[0], separator);
			const header = tableHeader(cells);
			if (!header) continue;
			if (cells.length > 1) return readTable(rawLines.slice(start), separator, header, 1);
			return readPlain(lines.slice(1));
		}
		if (first.includes('|') && !first.includes('](') && !fieldAddress(first)) return readTable(lines, '|', null, 0);
		return readPlain(lines);
	}

	// Addresses and names are compared in separate spaces: a page with no
	// address is the same page only as another page with no address.
	function pageKey(page) {
		const url = String(page && page.url || '').trim();
		if (url) return 'url\u001f' + normaliseImportUrl(url);
		const name = String(page && page.name || '').trim().toLowerCase();
		return name ? 'name\u001f' + name : '';
	}

	function parseSamplePageList(text, options) {
		const result = { entries: [], repeatedCount: 0, leftOutCount: 0 };
		if (typeof text !== 'string') return result;
		const settings = options || {};
		const limit = Number.isInteger(settings.limit) && settings.limit >= 0 ? settings.limit : DEFAULT_LIMIT;
		const inSample = new Set((Array.isArray(settings.existingPages) ? settings.existingPages : []).map(pageKey).filter(Boolean));
		const seen = new Set();
		const kept = [];
		readPaste(text).forEach(entry => {
			const derived = !entry.name;
			const page = {
				name: derived ? nameFromAddress(entry.url) : entry.name,
				url: entry.url,
				nameDerived: derived,
				inSample: false,
			};
			const key = pageKey(page);
			if (!key) return;
			if (seen.has(key)) {
				result.repeatedCount += 1;
				return;
			}
			seen.add(key);
			page.inSample = inSample.has(key);
			kept.push(page);
		});

		// The limit counts only pages not yet in the sample, so pasting the same
		// long list again after adding the first part lists the next part.
		let fresh = 0;
		kept.forEach(page => {
			if (page.inSample) {
				result.entries.push(page);
			} else if (fresh < limit) {
				result.entries.push(page);
				fresh += 1;
			} else {
				result.leftOutCount += 1;
			}
		});
		return result;
	}

	return {
		parseSamplePageList,
	};
}));
