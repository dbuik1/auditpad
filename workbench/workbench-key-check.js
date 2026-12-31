/* Auditpad Workbench – whether a file or a value holds a private key, an API
   key, an access token or a long password. The one check for every file taken
   in and every setup file or pack given out. docs/KEY_CHECK.md says what it
   looks for and what it can't see. Pure but for the answers it is given.

   Each returns null, or where the key is, never the key:
   inText(text)            { line } in text or markup
   inName(name)            { name: true } for a file's own name
   inValue(value)          { field } in a parsed document
   inZip(bytes, libraries) { part, under } in a Word or other zip file, the
                           zip files inside it included. `libraries` is
                           { PizZip }. Throws where a file can't be read, so a
                           caller must refuse the file.

   What they return has `sure: true` for a listed format, which is refused.
   Anything else is a guess, and has `places` and `marks` for every guess in
   the file. A guess is put to the person: settle(run) runs `run` until its
   result has no `guess`, or is not one, or the person stops, asking as useAnswers() said.
   What they let through is remembered by its marks, which can't be turned
   back into the value.

   place(where) is that in words, such as “on line 12”.
   withoutKeys(value) is a copy without the fields named for a credential.

   UMD: browser global `WorkbenchKeyCheck`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory(require('./workbench-key-formats.js'));
	else root.WorkbenchKeyCheck = factory(root.WorkbenchKeyFormats);
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Formats) {
	'use strict';

	// Field names that say they hold a credential, without their separators.
	// The bare word "key" is not one: shortcuts and checks use it.
	const SECRET_FIELDS = new Set([
		'apikey', 'aiapikey', 'xapikey', 'openaiapikey', 'apitoken', 'apisecret', 'token', 'tokens', 'accesstoken', 'authtoken',
		'bearertoken', 'refreshtoken', 'idtoken', 'sessiontoken', 'bearer', 'authorization', 'secret', 'secrets', 'secretkey',
		'clientsecret', 'password', 'passphrase', 'passcode', 'passwd', 'pwd', 'privatekey', 'signingkey', 'accesskey', 'encryptionkey', 'servicekey',
		'authkey', 'accountkey', 'sharedkey', 'credential', 'credentials', 'a11yaikey', 'fettleaiconfig',
	]);
	const secretField = name => SECRET_FIELDS.has(name.toLowerCase().replace(/[^a-z0-9]/g, ''));

	// ---- the listed formats ----

	function formatFinder(formats, boundary = '', flags = '') {
		const alternatives = formats.map(([, pattern], index) => `(?<format${index}>${pattern})`);
		const regex = new RegExp(`${boundary}(?:${alternatives.join('|')})`, flags);
		return text => {
			const match = regex.exec(text);
			if (!match) return null;
			const [kind] = formats.find((_, index) => match.groups[`format${index}`] !== undefined);
			return { kind, matched: match[0] };
		};
	}

	const formats = Formats.MARKED.concat(Formats.MARKED_BY_FETTLE);
	const boundary = '(?<![A-Za-z0-9])';
	const findMarked = formatFinder(formats.filter(([, , flags]) => !flags), boundary);
	const findCaseless = formatFinder(formats.filter(([, , flags]) => flags === 'i'), boundary, 'i');
	const markedIn = text => findMarked(text) || findCaseless(text);
	// The fixed letters a format starts with. A line that starts with them
	// does not carry on the line above.
	const starts = formats.map(([, pattern]) => /^[A-Za-z0-9_-]{3,}(?![{*+?\]])/.exec(pattern)).filter(Boolean).map(found => found[0]);
	// By chance a wrapped key's second line can too, so both ways are read.
	const ANY_BREAK = /(?<![ \t])[ \t]*\r?\n[ \t]*/g;
	const LINE_BREAK = new RegExp(`${ANY_BREAK.source}(?!${starts.concat('gh[pousr]_', 'gl[a-z]+-', '[srp]k[-_]').join('|')})`, 'g');
	// A copied key can carry a tab. Tabs also part the cells of a table, and
	// short cells joined up can look like a key, so one side has to look like
	// a piece of one.
	const AROUND_TAB = /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]+)\t(?=([A-Za-z0-9_-]+))/g;
	const keyPiece = part => /[A-Za-z0-9]{24}/.test(part) || (part.length >= 12 && /\d/.test(part) && /[A-Za-z]/.test(part));
	const tabsClosed = text => text.replace(AROUND_TAB, (whole, before, after) => (keyPiece(before) || keyPiece(after) ? before : whole));
	const findBytes = formatFinder(Formats.BYTES);
	const findHex = formatFinder([['Ed25519 or X25519 private key', '302e020100300506032b65(?:6e|70)042204']], '', 'i');

	// ---- a name with a random-looking value ----

	// What may stand between a name and its value.
	const BESIDE = '(?:["\'\\u201c\\u201d\\u2018\\u2019*`\\s([{\u2022-]|<[^<>]*>){0,60}';
	// A value can wrap, with nothing else on the lines it runs on to.
	const VALUE = '[^\\s"\'\\u201c\\u201d\\u2018\\u2019<>,;|`]';
	// An address, a path or a selector is not a value.
	const START = '(?!https?:|www\\.|[/#.])';
	const THEN = `(?:([ \\w.()-]{0,30}?)${BESIDE}(?:[:=|,;\\t\\n>\u2192]|\\s(?:is|was|-)\\s)|\\s)${BESIDE}${START}(${VALUE}{16,}|${VALUE}{6,}(?:[ \\t]*\\r?\\n[ \\t]*(?:(?!:)${VALUE}){4,}(?=[ \\t]*(?:\\r?\\n|$)))+)`;
	// The token a page puts in its own form is not a credential.
	const NAME = '(?<!(?:csrf|xsrf|forgery|authenticity|verification|middleware|request|form|captcha|design|public)[-_ ]?|(?<![A-Za-z0-9])_{1,2})(?:'
		+ '(?:api|private|secret|signing|access|client|auth|account|shared|encryption|service)[-_ ]?(?:access[-_ ]?)?key'
		+ `|token|secret|password|passphrase|passcode|passwd|pwd|credential)`;
	const NAMED = new RegExp(`(${NAME})${THEN}`, 'gi');
	// Set to a value with a colon or an equals sign, these take an id or a hash
	// as a key too.
	const KEY_SET = /^(?:(?:api|private|secret|signing|client|account|shared|encryption|service)[-_ ]?(?:access[-_ ]?)?key|secret)["'`*\s]*[:=]/i;
	const HEADING_CELL = new RegExp(NAME, 'i');
	// “Key” by itself also names shortcuts, columns and map legends.
	const KEY = new RegExp('(?<!(?:public|publishable|site|foreign|primary|sort|index|cache|query|object|translation)[-_ ]?|tur|mon|don)'
		+ `(key)(?!board|word|frame|stroke|press|code|down|up\\b)${THEN}`, 'gi');
	const SIGNED_IN = /:\/\/[^\s/:@]+:([^\s/@]{8,})@/g;
	const SENT = /\bbearer\s+([A-Za-z0-9._~+/=-]{16,})|\bauthorization["']?\s*[:=]\s*["']?basic\s+([A-Za-z0-9+/]{8,})/gi;

	// Words run together, with a number inside or after them, a numeronym
	// such as a11y, a number or a part of a date.
	const HUMP = '(?:[A-Z][a-z]{2,}|(?:To|Of|Is|In|On|By|At|As|Id|My|No)(?![a-z])|[A-Z]{2,}(?![a-z]))';
	const WORD = new RegExp(`^(?:[A-Za-z]?[a-z]+\\d{0,4}|[A-Z]+\\d{0,4}|\\d+|\\d+T\\d+Z?|\\d+Z|(?:[a-z]\\d\\d[a-z]|[a-z]{2,})?${HUMP}*(?:\\d{1,4}${HUMP}+)?\\d{0,4})$`);
	const pieces = value => value.split(/[^A-Za-z0-9]+/).filter(Boolean);
	// A UUID, a hash or a commit, with or without words in front of it.
	const idOrHash = value => /^sha(?:256|384|512)-/i.test(value) || pieces(value).every(piece => WORD.test(piece) || /^[0-9a-f]+$/i.test(piece));
	function looksRandom(value) {
		const all = pieces(value);
		const odd = all.filter(piece => !WORD.test(piece));
		if (odd.length > 1 || odd.some(piece => piece.length >= 8)) return new Set(odd.join('')).size >= 4;
		return all.length === 1 && value.length >= 28 && new Set(value).size >= 8;
	}
	const looksRandomAfterKey = value => looksRandom(value) && pieces(value).some(piece => piece.length >= 16 && !WORD.test(piece));
	function isGuess(name, words, value, whole) {
		const bare = value.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
		// Words after the name make a heading such as “Password hint missing”.
		const heading = /[ -]\w/.test(words || '');
		if (idOrHash(bare) && (heading || !KEY_SET.test(whole || ''))) return false;
		return heading || /^key$/i.test(name) ? looksRandomAfterKey(bare) : looksRandom(value);
	}

	// The cells of a line. A comma inside quotation marks is part of its cell.
	const cellsOf = (line, between) => (between === ',' ? line.match(/(?:"(?:[^"]|"")*"|[^,"]|")+|(?<=,|^)(?=,|$)/g) || [] : line.replace(/^\s*\||\|\s*$/g, '').split(between))
		.map(cell => cell.replace(/["'`*\s]+/g, ' ').trim());
	// A table can name a credential at the top of its column. Its first row
	// is headings where no cell is a number, a date or an id. The first cell
	// may be a label with its value beside it, so its column is read strictly.
	function inColumns(text) {
		const found = [];
		if (!HEADING_CELL.test(text)) return found;
		for (const between of ['\t', ',', ';', '|']) {
			let columns = null;
			for (const line of text.split('\n')) {
				const cells = line.includes(between) ? cellsOf(line, between) : [];
				if (cells.length < 2) { columns = null; continue; }
				if (!columns) {
					const headings = cells.every(cell => !/^\d+$|^\d{4}-\d\d/.test(cell) && !looksRandom(cell));
					columns = headings ? cells.map((cell, at) => ({ at, name: cell.length <= 40 && HEADING_CELL.exec(cell), cell })).filter(({ name }) => name) : [];
					continue;
				}
				for (const { at, name, cell } of columns) {
					const lines = (cells[at] || '').split(' ');
					const value = lines.length > 1 && lines.every(part => /^[A-Za-z0-9+/=_-]{8,}$/.test(part) && !idOrHash(part)) ? lines.join('') : cells[at] || '';
					if (value.length >= 16 && !/\s|^(?:https?:|www\.|[/#.])/.test(value) && isGuess(name[0], at && cell === name[0] ? '' : ' x', value)) found.push(value);
				}
			}
		}
		return found;
	}

	// ---- text ----

	const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', tab: '\t', newline: '\n', colon: ':', equals: '=', lowbar: '_', hyphen: '-' };
	const decoded = text => text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (all, hex, number, name) => {
		if (name) return ENTITIES[name.toLowerCase()] || '';
		const code = hex ? parseInt(hex, 16) : Number(number);
		return code <= 0x10ffff ? String.fromCodePoint(code) : '';
	});
	// Text as it reads without its HTML, Word or caption markup, a form
	// field's value included. A form field holds what follows its label, and
	// nothing after the field belongs to that label. Cells and blocks stay apart; anything else
	// inside a line joins up.
	const APART = '\u0001';
	const withoutMarkup = text => decoded(text
		.replace(/<w:noBreakHyphen\/>/g, '-')
		.replace(/<property\b[^<>]*\sname="([^"<>]*)"[^<>]*>/gi, '\n$1\t')
		.replace(/<(?:input|button|select|textarea|option)\b[^<>]*>/gi, tag => {
			const value = /\svalue=(?:"([^"<>]+)"|'([^'<>]+)')/i.exec(tag);
			return value && !/\stype=["']?(?:hidden|submit|button|reset|image|checkbox|radio)\b/i.test(tag) ? `\t${value[1] || value[2]}\n${APART}\n` : `\n${APART}\n`;
		})
		.replace(/(<t[dh]\b[^<>]*>)\s*<p\b[^<>]*>/gi, '$1')
		.replace(/(?:<\/(?:w:)?p>\s*)?<\/(?:w:tc|td|th|label)>|<w:tab\/>/gi, '\t')
		.replace(/<\/(?:w:p|w:tr|w:tbl|table|p|div|li|tr|dt|dd|h[1-6]|pre|form)>|<(?:w:br|w:cr|br|p|div|li|dt|dd|h[1-6]|pre|form|label)\b[^<>]*>/gi, '\n')
		.replace(/<[^<>]*>/g, ''));

	// Without Markdown's backslashes or the codes in a web address.
	const unescaped = text => text.replace(/\\([!-/:-@[-`{-~])/g, '$1').replace(/%([2-7][0-9A-F])/gi, (all, code) => String.fromCharCode(parseInt(code, 16)))
		.replace(/\\u00([2-7][0-9a-f])/gi, (all, code) => String.fromCharCode(parseInt(code, 16)));

	const INVISIBLE = /[\0\u00ad\u200b-\u200f\u2060\ufeff]/g;
	// A picture's data can spell a format's first letters by chance.
	const PICTURE_DATA = /(data:(?:image|font|video|audio)\/[\w.+-]+;base64,)[A-Za-z0-9+/=]+/g;

	// Each pair of lines keeps its own start, even if the prefix itself wraps.
	function acrossTwoLines(text) {
		const lines = text.split(/\r?\n/);
		for (let index = 1; index < lines.length; index++) {
			const found = markedIn(lines[index - 1].trimEnd() + lines[index].trimStart());
			if (found) return found;
		}
		return null;
	}

	function formatIn(text) {
		const packed = text.replace(/\s+/g, '');
		return markedIn(text)
			|| (text.includes('\n') && (markedIn(text.replace(LINE_BREAK, '')) || markedIn(text.replace(ANY_BREAK, '')) || acrossTwoLines(text)))
			|| (text.includes('\t') && markedIn(tabsClosed(text)))
			|| findBytes(packed) || findHex(packed.replace(/:/g, ''));
	}
	const clean = text => unescaped(text).replace(INVISIBLE, '');
	const CODED = /[<&\\%]/;
	const TAG = /<[a-z!/?][^<>]*>/i;

	// Whether the text holds a key in a listed format. Codes are read
	// wherever they stand, a link's address included.
	function holds(text) {
		if (text.length < 12) return null;
		return formatIn(text) || (CODED.test(text) ? formatIn(clean(decoded(text))) || formatIn(clean(withoutMarkup(text))) : null);
	}

	// ---- guesses ----

	// A short sum of a value, enough to know it again and too short to give
	// it back.
	function markOf(value) {
		let sum = 0x811c9dc5;
		for (const letter of value.replace(/[^A-Za-z0-9]/g, '')) sum = Math.imul(sum ^ letter.charCodeAt(0), 0x01000193) >>> 0;
		return sum.toString(16).padStart(8, '0');
	}
	const values = (pattern, text) => Array.from(text.matchAll(pattern))
		.filter(([whole, name, words, value]) => isGuess(name, words, value.replace(/\s+/g, ''), whole)).map(found => found[3]);
	const signIns = (pattern, text) => Array.from(text.matchAll(pattern), found => found[1] || found[2]).filter(looksRandom);
	const inPlain = text => [...values(NAMED, text), ...values(KEY, text), ...signIns(SENT, text), ...signIns(SIGNED_IN, text)];
	// A cell's own paragraphs and line breaks, so that it stays on its row.
	const oneLineCells = text => text.split(/(?=<\/(?:w:tc|t[dh])>)/i).map((part, at, all) => {
		const lower = at < all.length - 1 ? part.toLowerCase() : '';
		const start = Math.max(...['<w:tc>', '<w:tc ', '<td', '<th'].map(tag => lower.lastIndexOf(tag)));
		if (start < 0) return part;
		const cell = part.slice(start).replace(/<\/(?:w:)?p>|<(?:w:)?br\b[^<>]*>|\s*\n\s*/gi, ' ');
		return part.slice(0, start) + cell;
	}).join('');
	function guesses(text) {
		if (text.length < 12) return [];
		let found;
		if (TAG.test(text)) {
			const attributes = Array.from(text.matchAll(/\s[\w:.-]+=(?:"[^"<>]*"|'[^'<>]*')/g), ([one]) => one.trim()).join(`\n${APART}\n`);
			const elements = Array.from(text.matchAll(/<([\w:.-]{3,60})(?:\s[^<>]*)?>([^<>\s]{16,})<\//g), ([, name, value]) => `${name}: ${value}`).join(`\n${APART}\n`);
			found = [...inPlain(clean(withoutMarkup(text))), ...inPlain(clean(decoded(attributes))), ...inPlain(clean(decoded(elements))), ...inColumns(clean(withoutMarkup(oneLineCells(text))))];
		} else {
			const read = CODED.test(text) ? clean(decoded(text)) : text;
			found = [...inPlain(text), ...(read === text ? [] : inPlain(read)), ...inColumns(text)];
		}
		return Array.from(new Set(found.map(markOf))).filter(mark => !answers.has(mark));
	}

	let answers = new Set();
	let ask = null;
	/* `store` keeps what the person let through: { has(mark), add(mark) }.
	   `question(places, fileName)` asks and resolves to true to carry on. */
	function useAnswers(store, question) {
		answers = store;
		ask = question;
	}
	async function settle(run, fileName) {
		const name = () => (fileName && !inName(fileName) ? fileName : '');
		for (;;) {
			const result = await run();
			const guess = result && (result.guess || (result.marks && result));
			if (!guess || !ask || await ask(placesOf(guess), name()) !== true) return result;
			guess.marks.forEach(mark => answers.add(mark));
		}
	}

	const sure = where => Object.assign({ sure: true }, where);
	// One guess from many: `list` is [{ where, marks }].
	const guessed = list => (list.length ? Object.assign({ sure: false }, list[0].where, {
		places: list.map(({ where }) => where), marks: Array.from(new Set(list.flatMap(({ marks }) => marks))),
	}) : null);

	// Word turns some hyphens into dashes.
	const DASHES = /[\u2010-\u2015\u2212]/g;
	const readable = text => String(text).replace(PICTURE_DATA, '$1').replace(INVISIBLE, '').replace(DASHES, '-');

	// How many of `parts`, from the first, it takes to pass `test`.
	function reached(parts, joiner, test) {
		let without = 0;
		let within = parts.length;
		while (within - without > 1) {
			const middle = (without + within) >> 1;
			if (test(parts.slice(0, middle).join(joiner))) within = middle;
			else without = middle;
		}
		return within;
	}
	// Where each guess is, for as many as a question names. The rest go with
	// the last of them.
	const NAMED_PLACES = 5;
	const placed = (marks, parts, joiner, whereFor) => marks.slice(0, NAMED_PLACES).map((mark, at) => ({
		where: whereFor(reached(parts, joiner, text => guesses(text).includes(mark))),
		marks: at === NAMED_PLACES - 1 ? marks.slice(at) : [mark],
	}));

	function inText(text) {
		const plain = readable(text);
		const lines = plain.split('\n');
		if (holds(plain)) return sure({ line: reached(lines, '\n', holds) });
		return guessed(placed(guesses(plain), lines, '\n', line => ({ line })));
	}
	function inName(name) {
		const plain = readable(name);
		if (holds(plain)) return sure({ name: true });
		const marks = guesses(plain);
		return guessed(marks.length ? [{ where: { name: true }, marks }] : []);
	}

	// ---- a parsed document ----

	// A zip file held as a long run of base64 starts UEsDB. Its parts are
	// compressed, so inZip reads them where the file is opened.
	const isZipData = text => text.length > 1000 && /^\s*UEsDB[A-Za-z0-9+/=\s]+$/.test(text);

	const BESIDE_LABEL = ['value', 'val', 'text', 'content', 'description', 'answer', 'note', 'notes'];
	// A field named for a credential that holds one, not a label, a selector
	// or an id.
	function fieldHolds(name, value) {
		if (!secretField(name) || typeof value !== 'string' || !value || /\s|^(?:https?:|[/#.[])/.test(value)) return false;
		if (/tokens?$|^bearer$|^authorization$/i.test(name)) return value.length >= 16 && looksRandom(value) && !idOrHash(value);
		return !/^[A-Za-z][A-Za-z_.-]*$/.test(value) && !(/^(?:password|credentials?)$/i.test(name) && value.length >= 16 && idOrHash(value));
	}
	// A place may name a field or a heading, but not one with a part of a key.
	const START_OF_KEY = new RegExp(`(?:^|[^A-Za-z0-9])(?:${starts.join('|')})`);
	function echoesMatch(text, matched) {
		if (!matched) return false;
		const key = matched.toLowerCase();
		const words = clean(decoded(text)).toLowerCase().match(/[a-z0-9_-]{4,}/g) || [];
		return words.some(word => {
			if (key.includes(word)) return true;
			for (let start = 0; start <= word.length - 6; start++) {
				if (key.includes(word.slice(start, start + 6))) return true;
			}
			return false;
		});
	}
	const mayShow = (text, matched) => text.length <= 120 && !START_OF_KEY.test(text) && !holds(text) && !guesses(text).length
		&& !pieces(text).some(piece => piece.length >= 8 && !WORD.test(piece)) && !echoesMatch(text, matched);

	function inValue(value) {
		const open = [['', value]];
		const list = [];
		const shown = (field, found) => ({ field: mayShow(field, found?.matched) ? field : '' });
		const foundAt = (field, found) => {
			const safe = shown(field, found);
			return sure({ ...safe, ...(field && !safe.field ? { unnamedField: true } : {}), kind: found.kind });
		};
		const guess = (field, marks) => { if (marks.length) list.push({ where: shown(field), marks }); };
		while (open.length) {
			const [field, node] = open.pop();
			if (typeof node === 'string') {
				if (field === 'data' && isZipData(node)) {
					const found = findBytes(node.replace(/\s+/g, ''));
					if (found) return foundAt(field, found);
					continue;
				}
				const text = readable(node);
				const found = holds(text) || holds(readable(`${field}: ${node}`));
				if (found) return foundAt(field, found);
				const marks = guesses(text).concat(guesses(readable(`${field}: ${node}`)));
				if (fieldHolds(field, node) && !answers.has(markOf(node))) marks.push(markOf(node));
				guess(field, marks);
			} else if (Array.isArray(node)) {
				const rows = node.map(item => (Array.isArray(item) ? item.join('\t') : item));
				if (rows.length > 1 && rows.every(item => typeof item === 'string')) {
					const table = readable(rows.join('\n'));
					const found = holds(table);
					if (found) return foundAt(field, found);
					guess(field, guesses(table));
				}
				node.forEach(item => open.push([field, item]));
			} else if (node && typeof node === 'object') {
				if (typeof node.kty === 'string' && typeof node.d === 'string') return sure({ field: 'd', kind: Formats.PRIVATE_JWK });
				const label = [node.label, node.name, node.key, node.title].find(text => typeof text === 'string');
				if (label) {
					for (const name of BESIDE_LABEL) {
						if (typeof node[name] !== 'string') continue;
						const line = readable(`${label}: ${node[name]}`);
						const found = holds(line);
						if (found) return foundAt(name, found);
						guess(name, guesses(line));
					}
				}
				for (const name of Object.keys(node)) {
					const found = holds(readable(name));
					if (found) return sure({ field: '', kind: found.kind });
					guess('', guesses(readable(name)));
					open.push([name, node[name]]);
				}
			}
		}
		return guessed(list);
	}

	// ---- a Word file ----

	const BINARY = /\.(?:png|jpe?g|gif|bmp|tiff?|emf|wmf|webp|ico|odttf|ttf|otf|fntdata|wav|mp[34]|m4a)$/i;
	const PARTS = [
		[/^word\/document\.xml$/, 'text'], [/^word\/header/, 'header'], [/^word\/footer/, 'footer'], [/^word\/comments/, 'comment'],
		[/^word\/(?:footnotes|endnotes)/, 'note'], [/^docProps\//, 'properties'], [/\.rels$/, 'link'], [/^word\/embeddings\//, 'embedded'],
	];
	const partOf = name => (PARTS.find(([pattern]) => pattern.test(name)) || [null, 'hidden'])[1];
	const HEADING = /<w:pStyle w:val="(?:Heading|Title)[^"]*"/;

	// A file inside a file inside a file, and no further.
	const DEEPEST = 4;

	function inPart(name, text) {
		const plain = readable(text);
		const part = partOf(name);
		const paragraphs = part === 'text' ? plain.split('</w:p>') : [plain];
		const whereAt = (count, matched) => {
			const above = part === 'text' && paragraphs.slice(0, count - 1).filter(paragraph => HEADING.test(paragraph)).pop();
			const under = above ? withoutMarkup(above).replace(/\s+/g, ' ').trim() : '';
			return under && mayShow(under, matched) ? { part, under } : { part };
		};
		const found = holds(plain);
		if (found) return { sure: sure({ ...whereAt(reached(paragraphs, '</w:p>', holds), found.matched), kind: found.kind }) };
		return { guesses: placed(guesses(plain), paragraphs, '</w:p>', whereAt) };
	}
	function readZip(bytes, libraries, depth) {
		if (depth > DEEPEST) throw new Error('The file has too many files inside one another.');
		const zip = new libraries.PizZip(bytes);
		let list = [];
		for (const entry of Object.values(zip.files)) {
			if (holds(readable(entry.name))) return { sure: sure({ part: 'hidden' }) };
			if (entry.dir || BINARY.test(entry.name)) continue;
			const held = entry.asUint8Array();
			const zipped = held[0] === 0x50 && held[1] === 0x4b && held[2] === 3;
			const found = zipped ? readZip(held, libraries, depth + 1) : inPart(entry.name, new TextDecoder().decode(held));
			if (found.sure) return zipped ? { sure: sure({ part: 'embedded', kind: found.sure.kind }) } : found;
			list = list.concat(zipped ? found.guesses.map(({ marks }) => ({ where: { part: 'embedded' }, marks })) : found.guesses);
		}
		return { guesses: list };
	}
	function inZip(bytes, libraries) {
		const found = readZip(bytes, libraries, 1);
		return found.sure || guessed(found.guesses);
	}

	const PART_WORDS = Object.freeze({
		text: 'in the main text', header: 'in a header', footer: 'in a footer', comment: 'in a comment', note: 'in a footnote or endnote',
		properties: 'in the document properties', link: 'in the address of a link', embedded: 'in a file inside it', hidden: 'in a part Word does not show',
	});
	function place(where) {
		if (where.line) return `on line ${where.line}`;
		if (where.name) return 'in its name';
		if (where.part) return where.under ? `${PART_WORDS[where.part]}, under “${where.under}”` : PART_WORDS[where.part];
		if (where.unnamedField) return 'in a field';
		return where.field ? `in the field “${where.field}”` : 'in the name of a field';
	}

	// The places a question names, each once. `inside` is what holds them, and
	// `words` says where in their place.
	function placesOf(guess) {
		const words = guess.words ? [guess.words] : Array.from(new Set(guess.places.map(where => (guess.inside ? `${guess.inside}, ${place(where)}` : place(where)))));
		return words.slice(0, NAMED_PLACES).concat(words.length > NAMED_PLACES ? [`in ${words.length - NAMED_PLACES} more ${words.length - NAMED_PLACES === 1 ? 'place' : 'places'}`] : []);
	}

	function withoutKeys(value) {
		if (Array.isArray(value)) return value.map(withoutKeys);
		if (!value || typeof value !== 'object') return value;
		return Object.fromEntries(Object.entries(value).filter(([name]) => !secretField(name)).map(([name, inner]) => [name, withoutKeys(inner)]));
	}

	return Object.freeze({ inText, inName, inValue, inZip, place, withoutKeys, useAnswers, settle });
}));
