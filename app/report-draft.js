/* Auditpad report draft: works out a version 4 report format from the Word
   documents an organisation already has, by rule alone.

     recognise(name, outline)   what a document is: 'template', 'report',
                                'statement', 'checklist' or 'style-guide'
     isBlank(outline)           whether a template has nothing filled in
     build(readings, answers)   the draft
     namesIn(readings)          the names the documents give, which a request
                                to a model must not carry

   A reading is { id, name, kind: 'template' | 'report', outline }, with the
   outline FettleDocxWriter.readOutline gives. The draft is

     { structure, parts, questions, notes }

   `structure` is always whole and valid, whatever is still open. `parts`
   lists where each part of it came from: { path, settled, question, item,
   from }, with the key of the question it waits for or was answered by and
   the id of that question's item.
   A question is { key, reason, choices, also, items, weight }: `choices` are
   the ids of the answers that fit, the likeliest first, `also` the ids of the
   answers that would work but nothing points to, and `items` the places it
   covers, each { id, at, text, from, wordings, keepsFirst, reason, choices,
   also, settled }, with the reason and the answers of that place alone, and whether
   the answer given reached it. The question offers only what every item can
   take. `text` is the start of the first document's words, which a request to
   a model may quote. `wordings` is for the person alone: every different
   wording found in the place, whole, as { from, text }. `keepsFirst` is
   whether the answer 'fixed' keeps the first of several and drops the rest.
   `answers` holds one entry for each
   question answered, by its key: { choice, text? }, where `text` is the
   person's own wording for the choice 'text'. A question answered one item
   at a time has { items: { <item id>: { choice, text? } } } instead, and
   the items not named there stay open. Building again with the answers gives the
   next draft; nothing is changed in place.

   What the rules hold to:
   - a part is settled only where the documents show what it is. Anything
     else is a question, and a wrong part is worse than a question;
   - a blank template shows what is fixed. Reports show it only where
     clearly different clients share the same words, and then the person
     confirms it. Two reports for one client prove nothing;
   - an open part of a template keeps the template's words. An open part read
     from a report prints the marker for a part to complete, never the words
     it was read from, which may belong to a client;
   - words that name a client, a service or an address are never offered as
     fixed text;
   - question items quote the documents, so a draft stays on the device.

   Loads in the browser as a classic script (window.FettleReportDraft) after
   report-structure.js and report-known-words.js, and in Node through
   require. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./report-structure.js'), require('./report-known-words.js'));
	} else {
		root.FettleReportDraft = factory(root.FettleReportStructure, root.FettleKnownWords);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (structures, words) {
	'use strict';
	if (!structures || !words) throw new Error('The report structure is unavailable.');
	const { SOURCES, VALUES, BLOCKS, IMAGES } = structures;
	const { plain } = words;

	const MARKER = '[to be completed]';
	const COPY = { label: 'Detail', value: 'Information' };
	const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
	const unique = entries => Array.from(new Set(entries));
	const flat = entries => entries.flat();
	// Fixed text in a structure: a brace there would read as a token.
	const literal = text => String(text).replace(/\{/g, '{{').replace(/\}/g, '}}');
	const token = value => `{${value}}`;
	const TOKENS = /\{([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+)\}/g;
	const tokensIn = text => Array.from(String(text).replace(/\{\{|\}\}/g, '\u0000').matchAll(TOKENS), match => match[1]);
	const wordsOf = text => plain(text).split(' ').filter(Boolean);

	// ---- one document as a tree ----

	const textOf = pieces => pieces.map(piece => piece.text).join('').trim();
	const rowText = cells => cells.join(' | ');
	// What outline nodes say, a line for each paragraph, list item and row.
	const linesIn = nodes => flat(nodes.map(node => {
		if (node.kind === 'table') return node.rows.map(row => rowText(row.map(cell => linesIn(cell).join(' '))));
		if (node.kind === 'image') return [node.alt || ''];
		return node.items ? node.items.map(item => textOf(item.pieces)) : [textOf(node.pieces)];
	})).filter(text => text.trim());

	/* A line of a document: fixed text and the gaps a person fills in. Only a
	   template has gaps; in a report brackets are part of what was written. */
	function lineOf(pieces, template) {
		const segs = flat(pieces.map(piece => {
			if (piece.field !== undefined && (piece.empty || template)) return [{ slot: piece.field || piece.text.trim(), shown: piece.text, prompt: piece.text }];
			if (piece.field !== undefined) return [{ text: piece.text, field: piece.field }];
			return template ? words.segments(piece.text) : [{ text: piece.text }];
		}));
		if (segs.length) {
			const first = segs[0];
			const last = segs[segs.length - 1];
			if (first.text !== undefined) first.text = first.text.replace(/^\s+/, '');
			if (last.text !== undefined) last.text = last.text.replace(/\s+$/, '');
		}
		const kept = segs.filter(seg => seg.slot !== undefined || seg.text);
		return { segs: kept, text: kept.map(seg => (seg.slot !== undefined ? seg.shown : seg.text)).join('') };
	}
	const slotsOf = line => line.segs.filter(seg => seg.slot !== undefined);
	const onlySlot = line => {
		const slots = slotsOf(line);
		return slots.length === 1 && !line.segs.some(seg => seg.text !== undefined && /[\p{L}\p{N}]/u.test(seg.text)) ? slots[0] : null;
	};
	const blank = line => !line.segs.some(seg => seg.text !== undefined && /[\p{L}\p{N}]/u.test(seg.text));
	const splitLine = line => {
		const out = [[]];
		line.segs.forEach(seg => {
			if (seg.slot !== undefined) { out[out.length - 1].push(seg); return; }
			seg.text.split('\n').forEach((text, index) => {
				if (index) out.push([]);
				if (text) out[out.length - 1].push(Object.assign({}, seg, { text }));
			});
		});
		return out.map(segs => ({ segs, text: segs.map(seg => (seg.slot !== undefined ? seg.shown : seg.text)).join('') })).filter(entry => entry.text.trim());
	};
	// "Label: value" read into the two.
	function labelled(line) {
		const first = line.segs[0];
		if (!first || first.text === undefined) return null;
		const match = /^([^:\n]{2,60}?)(\s*:\s*)([^]*)$/.exec(first.text);
		if (!match || /^https?$/i.test(match[1]) || wordsOf(match[1]).length > 7) return null;
		const rest = (match[3] ? [{ text: match[3] }] : []).concat(line.segs.slice(1));
		return { label: match[1].trim(), join: match[2].replace(/\s*$/, ' '), rest: { segs: rest, text: rest.map(seg => (seg.slot !== undefined ? seg.shown : seg.text)).join('') } };
	}

	const NUMBERED = /^((?:\d+\.)*\d+)[.)]?\s+(?=\S)/;
	const CAPTION = /^(?:figure|fig\.?|image|screenshot)\s+(?:\d+(?:[.-]\d+)*|[A-Z]|\[[^\]]*\])\s*[:.\u2013-]?\s*/i;
	// A caption without the number in front of it, which Word keeps.
	function unnumbered(line) {
		let segs = line.segs;
		if (segs.length > 2 && segs[0].text !== undefined && /^(?:figure|fig\.?|image|screenshot)\s*$/i.test(segs[0].text) && segs[1].slot !== undefined && segs[2].text !== undefined) {
			segs = [Object.assign({}, segs[2], { text: segs[2].text.replace(/^\s*[:.\u2013-]?\s*/, '') })].concat(segs.slice(3));
		} else segs = segs.map((seg, index) => (index || seg.text === undefined ? seg : Object.assign({}, seg, { text: seg.text.replace(CAPTION, '') })));
		return { segs, text: segs.map(seg => (seg.slot !== undefined ? seg.shown : seg.text)).join('') };
	}

	const CONTENTS = /^(?:table of )?contents(?: page)?$/i;

	function readDocument(reading) {
		const template = reading.kind === 'template';
		const doc = { id: reading.id, name: reading.name, template, details: [], pages: new Set(), browsers: new Set(), findings: new Set(), cover: [], notes: [], others: [] };
		const nodes = reading.outline.nodes;
		const headings = nodes.filter(node => node.kind === 'heading');
		const drawn = !headings.length;
		const isHeading = node => node.kind === 'heading' || (drawn && node.kind === 'paragraph' && node.bold && textOf(node.pieces).length <= 80 && !/[.:]$/.test(textOf(node.pieces)));
		if (drawn && nodes.some(isHeading)) doc.notes.push('no-heading-styles');

		// Numbers somebody typed in front of most headings are numbering.
		// A success criterion's number is part of its name.
		const ownNumber = text => (words.itemOf(text) || {}).over === 'criterion';
		const countable = headings.filter(node => !ownNumber(textOf(node.pieces)));
		const typed = countable.filter(node => NUMBERED.test(textOf(node.pieces)));
		doc.numbered = countable.length > 1 && (typed.length >= countable.length * 0.6 || headings.filter(node => node.numbered).length >= headings.length * 0.6);

		const leafOf = node => {
			// A heading inside a table's cell is a bold line of that cell.
			if (node.kind === 'paragraph' || node.kind === 'heading') return { t: 'text', samples: [{ doc, bind: {}, line: lineOf(node.pieces, template), bold: node.kind === 'heading' || node.bold, style: node.style, caption: node.style === 'caption' }] };
			if (node.kind === 'list') return { t: 'list', samples: [{ doc, bind: {}, ordered: node.ordered, items: node.items.map(item => lineOf(item.pieces, template)) }] };
			if (node.kind === 'image') return { t: 'image', samples: [{ doc, bind: {}, alt: node.alt, caption: null }] };
			return { t: 'table', samples: [{ doc, bind: {}, header: node.header, rows: node.rows.map(row => row.map(cell => withCaptions(cell.map(leafOf)))) }] };
		};
		const top = { t: 'section', level: 0, kids: [] };
		const stack = [top];
		const starts = new Map();
		nodes.forEach((node, index) => {
			if (!isHeading(node)) {
				(stack.length === 1 ? doc.cover : stack[stack.length - 1].kids).push(leafOf(node));
				return;
			}
			const level = node.level || 1;
			while (stack[stack.length - 1].level >= level) stack.pop();
			const line = lineOf(node.pieces, template);
			const raw = line.text;
			if (NUMBERED.test(raw) && !ownNumber(raw) && line.segs[0].text !== undefined) {
				line.segs[0].text = line.segs[0].text.replace(/^(?:\d+\.)*\d+[.)]?\s+/, '');
				line.segs = line.segs.filter(seg => seg.slot !== undefined || seg.text);
				line.text = line.segs.map(seg => (seg.slot !== undefined ? seg.shown : seg.text)).join('');
			}
			const body = () => {
				const end = nodes.findIndex((other, at) => at > index && isHeading(other) && (other.level || 1) <= level);
				return linesIn(nodes.slice(index + 1, end < 0 ? nodes.length : end));
			};
			const section = { t: 'section', level, newPage: node.newPage, heads: [{ doc, bind: {}, line, body }], kids: [] };
			starts.set(section, index);
			stack[stack.length - 1].kids.push(section);
			stack.push(section);
		});
		const tidy = section => {
			section.kids = withCaptions(section.kids);
			section.kids.filter(kid => kid.t === 'section').forEach(tidy);
		};
		tidy(top);
		doc.cover = withCaptions(doc.cover);
		// One heading over the whole document is its title.
		while (top.kids.length === 1 && top.kids[0].t === 'section' && top.kids[0].kids.filter(kid => kid.t === 'section').length > 1 && !words.topicOf(top.kids[0].heads[0].line.text)) {
			const title = top.kids[0];
			doc.titles = (doc.titles || []).concat({ style: 'title', text: title.heads[0].line.text.trim() });
			doc.cover.push(...title.kids.filter(kid => kid.t !== 'section'));
			top.kids = title.kids.filter(kid => kid.t === 'section');
		}
		// A contents list is the document's own, heading and all.
		while (top.kids.length && top.kids[0].t === 'section' && !top.kids[0].kids.length && CONTENTS.test(top.kids[0].heads[0].line.text.trim())) top.kids.shift();
		doc.kids = top.kids;
		doc.start = top.kids.length ? starts.get(top.kids[0]) : null;
		readDetails(doc);
		return doc;
	}

	function withCaptions(kids) {
		const out = [];
		kids.forEach(kid => {
			const last = out[out.length - 1];
			const sample = kid.t === 'text' ? kid.samples[0] : null;
			if (sample && last && last.t === 'image' && !last.samples[0].caption && (sample.caption || CAPTION.test(sample.line.text))) last.samples[0].caption = sample.line;
			else out.push(kid);
		});
		return out;
	}

	// ---- what a report says about its own audit ----

	const cellLine = cell => {
		const lines = flat(cell.filter(node => node.t === 'text' || node.t === 'list').map(node => (node.t === 'text' ? [node.samples[0].line] : node.samples[0].items)));
		const segs = flat(lines.map((line, index) => (index ? [{ text: '\n' }] : []).concat(line.segs)));
		return { segs, text: segs.map(seg => (seg.slot !== undefined ? seg.shown : seg.text)).join('') };
	};
	const isPairs = sample => !!sample.rows.length && sample.rows.every(row => row.length === 2) && (() => {
		const labels = sample.rows.map(row => cellLine(row[0]));
		const rows = sample.header ? sample.rows.slice(1) : sample.rows;
		if (!rows.length || labels.some(line => blank(line))) return false;
		if (words.itemOf(labels[sample.header ? 1 : 0].text)) return false;
		const known = rows.filter(row => knownLabel(cellLine(row[0]).text)).length;
		if (!sample.header && known && rows.some(row => isAddress(cellLine(row[1]).text) && words.valuesFor(cellLine(row[0]).text, []).length)) return true;
		return known >= Math.max(1, rows.length * 0.4) && (!sample.header || known > 1 || !words.valuesFor(labels[0].text, Object.keys(SOURCES)).some(value => VALUES[value].source && /\.(name|number)$/.test(value)));
	})();
	const EVERY_SOURCE = Object.keys(SOURCES);
	const knownLabel = label => words.isClient(label) || words.isDate(label) || !!words.broader(label) || !!words.valuesFor(label, EVERY_SOURCE).length;

	function eachLeaf(kids, visit) {
		kids.forEach(kid => {
			if (kid.t === 'section' || kid.t === 'repeat') eachLeaf(kid.kids, visit);
			else visit(kid);
		});
	}

	/* A report's own project details, from its label and value pairs:
	   { value, text }, with 'client' for who it is for. They say which words
	   in its text are values, and whose report it is. */
	const isAddress = text => /^(?:https?:\/\/|www\.)\S+$/i.test(String(text).trim().replace(/\.$/, '')) || /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(String(text).trim());
	// "Website" can label a name or an address; what was written says which.
	const fitting = (value, written) => (value === 'project.title' && written.length && written.every(isAddress) ? 'project.address' : value);
	function readDetails(doc) {
		if (doc.template) return;
		const add = (label, text) => {
			const clean = String(text || '').trim();
			const value = words.isClient(label) ? 'client' : fitting((words.valuesFor(label, []) || [])[0], [clean]);
			const naming = value === 'client' || value === 'project.title';
			if (!value || clean.length < (naming ? 2 : 3) || clean.length > 160 || clean.includes('\n') || clean === MARKER) return;
			if (!doc.details.some(entry => entry.value === value)) doc.details.push({ value, text: clean });
			else if (naming) doc.others.push(clean);
		};
		const visit = kid => {
			const sample = kid.samples[0];
			if (kid.t === 'text') {
				splitLine(sample.line).forEach(line => {
					line.segs.forEach(seg => { if (seg.field) add(seg.field, seg.text); });
					const pair = labelled(line);
					if (pair) add(pair.label, pair.rest.text);
					const named = /^(?:prepared|produced|written|report|audit) (?:for|by)\s+(.+)$/i.exec(line.text);
					if (named && !/[.!?]\s*\S/.test(named[1])) add(/ by\s/i.test(line.text) ? 'prepared by' : 'prepared for', named[1].replace(/\.$/, ''));
				});
			} else if (kid.t === 'list') {
				sample.items.forEach(line => { const pair = labelled(line); if (pair) add(pair.label, pair.rest.text); });
			} else if (kid.t === 'table') {
				if (isPairs(sample)) sample.rows.forEach(row => add(cellLine(row[0]).text, cellLine(row[1]).text));
			}
		};
		eachLeaf(doc.cover, visit);
		const put = (value, text, stated) => { if (!doc.details.some(entry => entry.value === value)) doc.details.push({ value, text: text.trim(), stated }); };
		const titles = (doc.titles || []).concat(flat(doc.cover.filter(kid => kid.t === 'text').map(kid => splitLine(kid.samples[0].line).map(line => ({ style: kid.samples[0].style, text: line.text.trim() })))));
		/* Other names a title gives: either side of its colon or dash, and
		   "For …". These are looked for in text offered as fixed, and are too
		   loose to print as the client or the service. */
		doc.called = flat(titles.map(({ style, text }) => {
			if (text.length > 160) return [];
			const given = /^for\s+(\S.*)$/i.exec(text);
			if (given) return [given[1]];
			return /^(?:sub)?title$/i.test(style || '') ? text.split(/:\s+|\s[\u2013\u2014-]\s/) : [];
		})).map(text => text.trim().replace(/^(?:the|an?)\s+/i, '')).filter(text => text.length > 2 && !wordsOf(text).every(word => REPORT_WORDS.has(word) || word === 'check' || /^\d+$/.test(word)));
		titles.forEach(({ style, text }) => {
			if (text.length > 100 || /:|\b(?:19|20)\d\d\b/.test(text.replace(/^[^:]*\b(?:audit|report|review|evaluation|assessment)\s*:/i, ''))) return;
			const about = /\b(?:audit|report|review|evaluation|assessment)\s*(?:of|for|on|:|[\u2013-])\s*(\S.*)$/i.exec(text);
			const said = about ? about[1] : text;
			if (wordsOf(said).every(word => REPORT_WORDS.has(word) || /^\d+$/.test(word))) return;
			if (about || /\s(?:website|web ?site|app|application|intranet|portal|online (?:shop|store|service))$/i.test(said)) put('project.title', said);
			else if (/^(?:sub)?title$/i.test(style || '')) put('client', said);
		});
		// Only the opening sections describe the audit; further in, a label
		// belongs to one finding or page.
		const opening = doc.kids.filter(kid => {
			const topic = words.topicOf(kid.heads[0].line.text);
			return !topic || !['findings', 'automated-testing', 'conformance-table', 'browser-customisation', 'pages', 'criteria', 'principles', 'severity-scale'].includes(topic.id);
		});
		opening.forEach(section => eachLeaf(section.kids, visit));
		opening.forEach(section => eachLeaf(section.kids, kid => {
			if (kid.t !== 'text') return;
			const text = kid.samples[0].line.text;
			const address = /\bat\s+((?:https?:\/\/|www\.)[^\s,;)]*[^\s,;).])/i.exec(text);
			if (address) put('project.address', address[1], true);
			const standard = /\bWCAG\s+2\.\d,?\s+(?:at\s+)?(?:conformance\s+)?(?:level\s+)?A{1,3}\b/.exec(text);
			if (standard && !doc.details.some(entry => entry.stated && entry.value === 'project.target')) doc.details.push({ value: 'project.target', text: standard[0], stated: true });
		}));
		const column = (sample, over, values) => (sample.rows[0] || []).findIndex(cell => values.includes(words.valuesFor(cellLine(cell).text, [over]).find(value => value.startsWith(`${over}.`))));
		const listNames = (kid, over, values, into) => {
			if (kid.t !== 'table' || isPairs(kid.samples[0])) return;
			const at = column(kid.samples[0], over, values);
			if (at >= 0) kid.samples[0].rows.slice(1).forEach(row => {
				const name = row[at] ? cellLine(row[at]).text.split('\n')[0] : '';
				if (!words.segments(name).some(seg => seg.slot !== undefined)) into.add(plain(name));
			});
		};
		opening.forEach(section => eachLeaf(section.kids, kid => listNames(kid, 'page', ['page.name'], doc.pages)));
		eachLeaf(doc.kids, kid => {
			if (kid.t !== 'table') return;
			if (column(kid.samples[0], 'browser', ['browser.version']) >= 0) listNames(kid, 'browser', ['browser.name'], doc.browsers);
			if (findingTable(kid)) ['finding.position', 'finding.name'].forEach(value => listNames(kid, 'finding', [value], doc.findings));
		});
		(function lists(kids) {
			kids.filter(kid => kid.t === 'section').forEach(section => {
				const topic = words.topicOf(section.heads[0].line.text);
				if (topic && topic.id === 'sample') section.kids.filter(kid => kid.t === 'list').forEach(kid => kid.samples[0].items.forEach(line => doc.pages.add(plain(line.text.split(/\s[\u2013-]\s|:|\(|,/)[0]))));
				lists(section.kids);
			});
		}(doc.kids));
		[doc.pages, doc.browsers, doc.findings].forEach(set => set.delete(''));
	}

	// Words a report's own title is made of, whoever it is for.
	const REPORT_WORDS = new Set('a aa aaa accessibility and app assessment audit client compliance conformance confidential detailed digital draft evaluation executive final findings for full interim level manual of on report results retest review summary technical test testing the version wcag web website'.split(' '));
	const GENERIC = new Set('the and for of a an in on to council borough city county town district service services website websites web gov govt co uk ie net nhs ac edu example site app application online web portal limited ltd group trust company organisation university college school library libraries office department public digital accessibility audit report example org com http https www test testing page'.split(' '));
	const NAMING = ['client', 'project.title', 'project.address'];
	const nameWords = doc => new Set(flat(doc.details.filter(entry => NAMING.includes(entry.value)).map(entry => wordsOf(entry.text))).filter(word => word.length > 2 && !GENERIC.has(word) && !/^\d+$/.test(word)));
	/* Every way a report's client or service could be named in its text: a
	   distinctive word, the whole name however ordinary its words, its
	   initials, or a word its web address is run together from. */
	function namesOf(doc) {
		const given = doc.details.filter(entry => entry.value === 'client' || entry.value === 'project.title').map(entry => entry.text).concat(doc.called || [], doc.others);
		const distinct = wordsOf((doc.called || []).map(text => (text.match(/\p{Lu}[\p{L}\p{N}]*/gu) || []).join(' ')).join(' ')).filter(word => word.length > 2 && !GENERIC.has(word) && !REPORT_WORDS.has(word) && !/^\d+$/.test(word));
		const hosts = doc.details.filter(entry => entry.value === 'project.address').concat((doc.called || []).filter(isAddress).map(text => ({ text }))).map(entry => entry.text.toLowerCase().replace(/^https?:\/\//, '').split('/')[0].replace(/^www\.|\.[a-z]+$/g, ''));
		const whole = flat(given.map(text => [text, text.replace(/\s+(?:ltd|limited|plc|llp|inc|cic|cio)\.?$/i, '')])).map(plain).filter(text => text.length > 2);
		// A name of two letters is looked for as it is written: "it" is a word.
		const short = given.map(text => text.trim()).filter(text => /^[\p{L}\p{N}]{2}$/u.test(text));
		const initials = given.map(text => (text.match(/[\p{L}\p{N}]+/gu) || []).filter(word => /^\p{Lu}/u.test(word)).map(word => word[0]).join('')).filter(text => text.length > 2);
		return { words: new Set([...nameWords(doc), ...distinct]), hosts, whole: unique(whole), initials: unique(flat(initials.map(text => [text, text.replace(/[LC]$/, '')]))).filter(text => text.length > 2).concat(short) };
	}
	function mentions(names, text) {
		const raw = String(text).replace(TOKENS, ' ').replace(/(\p{L})['\u2019]s\b/gu, '$1');
		const read = ` ${plain(raw)} `;
		return wordsOf(raw).some(word => names.words.has(word) || (/s$/.test(word) && names.words.has(word.slice(0, -1))))
			|| (raw.match(/\p{Lu}[\p{L}\p{N}]+/gu) || []).some(word => word.length > 4 && !GENERIC.has(word.toLowerCase()) && names.hosts.some(host => host.includes(word.toLowerCase())))
			|| names.whole.some(name => read.includes(` ${name} `))
			|| (raw.match(/[\p{L}\p{N}]+/gu) || []).some(word => names.initials.includes(word));
	}
	/* Whether two reports are plainly for different clients: each names its
	   client, service or address, and the names share no word that means
	   anything. Not knowing counts as no. */
	function differentClients(a, b) {
		const left = nameWords(a);
		const right = nameWords(b);
		const both = NAMING.filter(value => [a, b].every(doc => doc.details.some(entry => entry.value === value)));
		return !!left.size && !!right.size && !!both.length && !Array.from(left).some(word => right.has(word));
	}

	// ---- parts that repeat within one document ----

	const nests = (over, scope) => !scope.includes(over) && (!scope.length || SOURCES[over].within.includes(scope[scope.length - 1]));
	const headLine = section => section.heads[0].line;

	// The finding fields a run of parts labels: two or more make it a finding.
	const STRONG = ['finding.severity', 'finding.recommendation', 'finding.criteria', 'finding.description', 'finding.scope', 'finding.tool'];
	function findingFields(kids) {
		const found = new Set();
		const add = label => {
			const value = words.valuesFor(label, ['finding'])[0];
			if (value && STRONG.includes(value)) found.add(value);
		};
		kids.forEach(kid => {
			if (kid.t === 'section') { add(headLine(kid).text); return; }
			if (kid.t === 'repeat' || kid.t === 'image') return;
			const sample = kid.samples[0];
			if (kid.t === 'text') {
				splitLine(sample.line).forEach(line => { const pair = labelled(line); if (pair) add(pair.label); });
				if (sample.bold) add(sample.line.text);
			}
			if (kid.t === 'list') sample.items.forEach(line => { const pair = labelled(line); if (pair) add(pair.label); });
			if (kid.t === 'table' && isPairs(sample)) sample.rows.forEach(row => add(cellLine(row[0]).text));
		});
		return found;
	}

	const BEFORE = /\b(?:before|default|original|standard|unchanged|without|usual|normal)\b/i;
	// A table with a row for each finding.
	const findingTable = kid => kid.t === 'table' && !!kid.samples[0].rows.length && !isPairs(kid.samples[0])
		&& unique(flat(kid.samples[0].rows[0].map(cell => words.valuesFor(cellLine(cell).text, ['finding']).slice(0, 1)))).filter(value => STRONG.includes(value) || value === 'finding.name').length > 1;

	/* What a section's heading says it is one of: { over, pattern, bind,
	   sure }, with the heading as a pattern holding the item's values. */
	function headingItem(section, doc, scope, topic) {
		const line = headLine(section);
		const gap = onlySlot(line);
		const slots = slotsOf(line);
		if (slots.length) {
			const inCustomisation = topic && topic.id === 'browser-customisation';
			const order = topic && topic.over ? [topic.over].concat(EVERY_SOURCE) : EVERY_SOURCE;
			for (const over of unique(order)) {
				if (!nests(over, scope)) continue;
				const own_ = slots.map(slot => {
					const name = slot.slot.replace(/\s+\d+$/, '');
					if (words.isClient(name) || !name) return null;
					if (/^(name|title|number|no|result)$/i.test(name) && !(topic && topic.over === over)) return null;
					const found = words.valuesFor(name, [over]).filter(value => value.startsWith(`${over}.`));
					const before = line.segs[line.segs.indexOf(slot) - 1];
					const counted = /\b(issue|finding|barrier|page|no\.?|#)\s*$/i.test((before && before.text) || '') && slots.length > 1 && slot === slots[0];
					return counted ? `${over}.position` : found.find(value => /\.(name|number|level|version|severity|criteria)$/.test(value)) || found[0] || null;
				});
				const named = gap && words.slotItem(gap.slot);
				if (named && named.over === over) return { over, pattern: named.text, bind: {}, sure: true };
				const direct = words.sourceIn(line.text) === over || inCustomisation;
				if (own_.every(Boolean) && (gap ? direct || own_[0].endsWith('.name') : direct || own_.some(value => value.endsWith('.name')))) {
					const pattern = line.segs.map(seg => (seg.slot !== undefined ? token(own_[slots.indexOf(seg)]) : literal(seg.text))).join('');
					if (tokensIn(pattern).every(value => !(VALUES[value] || {}).optional)) return { over, pattern, bind: {}, sure: true };
				}
			}
			const prefix = words.itemOf(line.text.replace(/\[[^\]]*\]|\{\{[^}]*\}\}/g, 'X1').replace(/X1\s*$/, 'Name'));
			if (prefix && prefix.numbered && nests(prefix.over, scope)) return { over: prefix.over, pattern: prefix.pattern, bind: {}, sure: true };
			return null;
		}
		const item = words.itemOf(line.text);
		if (item && nests(item.over, scope)) return Object.assign({ sure: !!item.numbered || item.over !== 'severity' || !item.foreign }, item);
		if (topic && topic.id === 'browser-customisation' && nests('browser', scope) && !words.isKnownHeading(line.text) && !BEFORE.test(line.text)) {
			// A browser nobody has listed is still one by its version, or by
			// being among the browsers the report says it used.
			const versioned = /^(.*\p{L}.*?)\s+v?(\d+(?:\.\d+)*)$/u.exec(line.text);
			if (versioned) return { over: 'browser', pattern: '{browser.name} {browser.version}', bind: { 'browser.name': versioned[1], 'browser.version': versioned[2] }, sure: true };
			const used = doc.details.find(entry => entry.value === 'audit.browsers');
			if (doc.browsers.has(plain(line.text)) || (used && ` ${plain(used.text)} `.includes(` ${plain(line.text)} `))) return { over: 'browser', pattern: '{browser.name}', bind: { 'browser.name': line.text }, sure: true };
		}
		if (nests('area', scope) && words.isArea(line.text) && findingFields(section.kids).size < 2 && ((topic && topic.id === 'findings') || section.kids.some(findingTable))) {
			return { over: 'area', pattern: '{area.name}', bind: { 'area.name': line.text }, sure: true, renamed: true };
		}
		if (doc.pages.has(plain(line.text)) && nests('page', scope)) return { over: 'page', pattern: '{page.name}', bind: { 'page.name': line.text }, sure: true };
		return null;
	}

	const withBind = (kids, bind) => kids.map(kid => {
		const copy = Object.assign({}, kid);
		if (kid.kids) copy.kids = withBind(kid.kids, bind);
		if (kid.heads) copy.heads = kid.heads.map(sample => Object.assign({}, sample, { bind: Object.assign({}, sample.bind, bind) }));
		if (kid.samples) copy.samples = kid.samples.map(sample => Object.assign({}, sample, { bind: Object.assign({}, sample.bind, bind) }));
		return copy;
	});

	function foldInstances(over, sections, items, doc, scope, topic, extra) {
		const bodies = sections.map((section, index) => {
			const item = items[index] || { pattern: token(`${over}.name`), bind: headLine(section).text ? { [`${over}.name`]: headLine(section).text } : {} };
			const bound = withBind([Object.assign({}, section, { heads: section.heads.map(head => Object.assign({}, head, { pattern: item.pattern })) })], item.bind)[0];
			bound.kids = fold(bound.kids, doc, scope.concat(over), topic);
			return bound;
		});
		const merged = bodies.slice(1).reduce((whole, next) => mergeNode(whole, next), bodies[0]);
		return Object.assign({ t: 'repeat', over, kids: [merged], docs: [doc], sure: true, count: sections.length }, extra);
	}

	/* A document's parts with each run of like sections, or of like tables,
	   folded into one repeat whose parts carry every instance as a sample. */
	function fold(kids, doc, scope, parentTopic) {
		let nodes = kids;
		// "Repeat this section for each issue" says so outright.
		let told = null;
		nodes = nodes.filter(kid => {
			if (kid.t !== 'text' || !doc.template) return true;
			const over = words.repeatDirective(kid.samples[0].line.text);
			if (!over || kid.samples[0].line.text.length > 240) return true;
			told = over;
			return false;
		});
		const sections = nodes.filter(kid => kid.t === 'section');
		const topicFor = section => words.topicOf(headLine(section).text);
		const items = new Map(sections.map(section => [section, headingItem(section, doc, scope, parentTopic)]));
		// One area with nothing found in it has no table to show what it is.
		if (sections.some(section => (items.get(section) || {}).renamed)) {
			sections.filter(section => !items.get(section) && words.isArea(headLine(section).text)).forEach(section => items.set(section, { over: 'area', pattern: '{area.name}', bind: { 'area.name': headLine(section).text }, sure: true, renamed: true }));
		}
		const labelHead = section => scope.length && scope[scope.length - 1] === 'finding' && words.valuesFor(headLine(section).text, ['finding']).some(value => value.startsWith('finding.'));
		const findingsHere = nests('finding', scope) && ((parentTopic && ['findings', 'automated-testing'].includes(parentTopic.id)) || ['page', 'area', 'severity', 'criterion', 'principle'].includes(scope[scope.length - 1]) || told === 'finding');
		const asFinding = section => {
			if (items.get(section) || !nests('finding', scope) || labelHead(section)) return false;
			const topic = topicFor(section);
			if (topic && topic.exact && topic.id !== 'findings') return false;
			const fields = findingFields(section.kids).size;
			return findingsHere ? fields >= 1 || (!words.isKnownHeading(headLine(section).text) && !doc.template && !section.kids.some(kid => kid.t === 'section')) : fields >= 2 && !(topic && topic.exact);
		};

		// The one source most of these sections are items of, taken in turn.
		const sources = unique(sections.map(section => (items.get(section) || {}).over).filter(Boolean));
		const plans = sources.map(over => {
			const members = sections.filter(section => (items.get(section) || {}).over === over);
			const wanted = members.some(section => items.get(section).sure && (slotsOf(headLine(section)).length || items.get(section).numbered))
				|| members.length > 1 || (parentTopic && parentTopic.over === over) || told === over;
			return wanted ? { over, members, sure: members.every(section => items.get(section).sure) } : null;
		}).filter(Boolean);
		const implied = sections.filter(asFinding);
		if (implied.length && !plans.some(plan => plan.over === 'finding')) {
			plans.push({ over: 'finding', members: implied, sure: doc.template || implied.every(section => findingFields(section.kids).size >= 1) });
		} else if (implied.length) plans.find(plan => plan.over === 'finding').members.push(...implied);

		const taken = new Map();
		plans.forEach(plan => {
			plan.members.sort((a, b) => sections.indexOf(a) - sections.indexOf(b));
			plan.members.forEach(section => taken.set(section, plan));
		});
		const out = [];
		nodes.forEach(kid => {
			if (kid.t !== 'section') { out.push(kid); return; }
			const plan = taken.get(kid);
			if (!plan) {
				const topic = topicFor(kid);
				out.push(Object.assign({}, kid, { kids: fold(kid.kids, doc, scope, topic || (parentTopic && parentTopic.id === 'browser-customisation' ? parentTopic : null)) }));
			} else if (!plan.done) {
				plan.done = true;
				const foreign = plan.over === 'severity' && plan.members.some(section => items.get(section).foreign);
				out.push(foldInstances(plan.over, plan.members, plan.members.map(section => items.get(section)), doc, scope, parentTopic, { sure: plan.sure, foreign: foreign ? plan.members.map(section => items.get(section).bind['severity.name']) : null }));
			}
		});
		return foldTables(out, doc, scope, parentTopic, told);
	}

	/* A finding laid out without a heading of its own: a table of labels and
	   values for each, or one set of labelled lines. */
	function foldTables(kids, doc, scope, topic, told) {
		if (!nests('finding', scope) || scope.includes('finding')) return kids;
		const leaves = kids.filter(kid => kid.t !== 'section' && kid.t !== 'repeat');
		const tables = leaves.filter(kid => kid.t === 'table' && isPairs(kid.samples[0]) && findingFields([kid]).size >= 2);
		const opens = kid => kid.t === 'text' && kid.samples[0].bold && !doc.template && !labelled(kid.samples[0].line) && !words.isKnownHeading(kid.samples[0].line.text) && kid.samples[0].line.text.length < 140;
		// The line that opens a finding is its name, often after its number.
		const opened = group => {
			const line = group[0].samples[0].line.text;
			const match = /^([A-Z]{0,4}[-\u2013]?\d+)(\s*[.:)]\s*|\s+(?:[\u2013-]\s+)?)(\D.*)$/.exec(line);
			const name = match ? match[3] : line;
			const lead = Object.assign({}, group[0], { samples: group[0].samples.map(sample => Object.assign({}, sample, { pattern: match ? `{finding.position}${match[2]}{finding.name}` : '{finding.name}' })) });
			return withBind([lead].concat(group.slice(1)), { 'finding.name': name });
		};
		const build = groups => Object.assign({ t: 'repeat', over: 'finding', docs: [doc], sure: true, count: groups.length }, { kids: groups.slice(1).reduce((whole, next) => mergeKids(whole, next), groups[0]) });
		if (tables.length) {
			// The pictures right after a finding's table are its own.
			const groups = tables.map(table => {
				const group = [table];
				for (let at = kids.indexOf(table) + 1; at < kids.length && kids[at].t === 'image'; at++) group.push(kids[at]);
				return group;
			});
			const leads = tables.map(table => kids[kids.indexOf(table) - 1]);
			const led = leads.every(kid => kid && kid.t === 'text' && opens(kid));
			const inside = flat(groups).concat(led ? leads : []);
			const start = led ? leads[0] : tables[0];
			const repeat = build(led ? groups.map((group, index) => opened([leads[index]].concat(group))) : groups);
			return kids.filter(kid => !inside.includes(kid) || kid === start).map(kid => (kid === start ? repeat : kid));
		}
		if (leaves.some(opens) && !kids.some(kid => kid.t === 'repeat')) {
			const starts = kids.map((kid, index) => (opens(kid) ? index : -1)).filter(index => index >= 0);
			const until = kids.findIndex((kid, index) => index > starts[0] && kid.t === 'section');
			const end = until < 0 ? kids.length : until;
			const groups = starts.filter(index => index < end).map((index, at, all) => kids.slice(index, at + 1 < all.length ? all[at + 1] : end));
			if (groups.every(group => findingFields(group.slice(1)).size >= 1)) {
				const repeat = build(groups.map(opened));
				return kids.slice(0, starts[0]).concat(repeat, kids.slice(end));
			}
		}
		if ((topic && topic.id === 'findings') || told === 'finding') {
			const first = leaves.findIndex(kid => findingFields([kid]).size >= 1);
			if (first >= 0 && findingFields(leaves).size >= 2 && !kids.some(kid => kid.t === 'repeat' && kid.over === 'finding')) {
				const inside = leaves.slice(first);
				return kids.filter(kid => !inside.includes(kid) || kid === inside[0]).map(kid => (kid === inside[0] ? build([inside]) : kid));
			}
		}
		return kids;
	}

	// ---- lining copies up ----

	// Lining up compares every part of one copy with every part of another,
	// so what a comparison needs of a part is worked out once.
	const remembered = make => {
		const known = new WeakMap();
		return key => {
			if (!known.has(key)) known.set(key, make(key));
			return known.get(key);
		};
	};
	const counted = text => {
		const counts = new Map();
		const said = wordsOf(text);
		said.forEach(word => counts.set(word, (counts.get(word) || 0) + 1));
		return { counts, total: said.length };
	};
	// How much of two texts is the same words, however they are ordered.
	const overlap = (left, right) => {
		if (!left.total || !right.total) return 0;
		let same = 0;
		left.counts.forEach((count, word) => { same += Math.min(count, right.counts.get(word) || 0); });
		return (2 * same) / (left.total + right.total);
	};
	const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
	// What a report wrote in each gap of a template's line, or null where
	// the rest of the line isn't the template's.
	function gapsFilled(line, text) {
		const slots = slotsOf(line);
		if (!slots.length || blank(line)) return null;
		// The fixed words are looked for one after another, each at the first
		// place it fits. One pattern for the whole line would try every way of
		// sharing a long text between the gaps.
		const written = text.trim();
		const filled = [];
		let at = 0;
		let open = -1;
		for (const [index, seg] of line.segs.entries()) {
			if (seg.slot !== undefined) {
				if (open >= 0) filled.push('');
				open = at;
				continue;
			}
			const last = index === line.segs.length - 1;
			const pattern = new RegExp(`${escape(seg.text)}${last ? '$' : ''}`, open < 0 ? 'iy' : 'ig');
			pattern.lastIndex = at;
			const match = pattern.exec(written);
			if (!match) return null;
			if (open >= 0) filled.push(written.slice(open, match.index));
			open = -1;
			at = match.index + match[0].length;
		}
		if (open >= 0) filled.push(written.slice(open));
		return filled;
	}
	const lineFacts = remembered(line => {
		const pair = labelled(line);
		return { plain: plain(line.text), words: counted(line.text), label: pair ? plain(pair.label) : null, none: words.isNone(line.text) };
	});
	function likeLines(a, b) {
		const left = lineFacts(a);
		const right = lineFacts(b);
		if (left.plain === right.plain) return 1;
		if (slotsOf(a).length || slotsOf(b).length) {
			const [gapped, other] = slotsOf(a).length ? [a, b] : [b, a];
			if (gapsFilled(gapped, other.text)) return 0.95;
			// A gap for a name or a date is not where a sentence was written.
			const short = slotsOf(gapped).every(seg => words.isClient(seg.slot) || words.isDate(seg.slot));
			if (blank(gapped)) return short && /[.!?]$/.test(other.text.trim()) ? 0.15 : 0.35;
		}
		if (left.label !== null && left.label === right.label) return 0.9;
		return Math.max(0.15, overlap(left.words, right.words) * 0.9);
	}
	const headsOf = sample => (sample.rows[0] || []).map(cell => cellLine(cell).text).join(' ');
	const firstsOf = sample => sample.rows.map(row => (row[0] ? cellLine(row[0]).text : '')).join(' ');
	const itemWords = remembered(sample => counted(sample.items.map(item => item.text).join(' ')));
	const tableWords = remembered(sample => ({ heads: counted(headsOf(sample)), firsts: counted(firstsOf(sample)) }));
	const bodyWords = remembered(section => counted(JSON.stringify(section.kids.map(function text(kid) { return kid.kids ? kid.kids.map(text) : kid.t === 'text' ? kid.samples[0].line.text : kid.t === 'table' ? headsOf(kid.samples[0]) : kid.t === 'list' ? kid.samples[0].items.map(item => item.text) : ''; }))));
	// The closest pair of examples. A part that repeats has one for every
	// page or finding, and the first few dozen show what it is.
	const EXAMPLES = 40;
	const best = (a, b, score) => {
		let top = 0;
		for (let i = 0; i < a.length && i < EXAMPLES; i++) {
			for (let j = 0; j < b.length && j < EXAMPLES; j++) {
				top = Math.max(top, score(a[i], b[j]));
				if (top >= 1) return top;
			}
		}
		return top;
	};

	function likeness(a, b) {
		if (a.t !== b.t) return 0;
		switch (a.t) {
			case 'repeat': return a.over === b.over ? 1 : 0;
			case 'text':
				// "No issues found" stands in for a part; it is never that part.
				if (lineFacts(a.samples[0].line).none !== lineFacts(b.samples[0].line).none) return 0;
				return best(a.samples, b.samples, (left, right) => likeLines(left.line, right.line));
			case 'list': return 0.3 + 0.6 * best(a.samples, b.samples, (left, right) => overlap(itemWords(left), itemWords(right)));
			case 'image': return 0.5;
			case 'table': return 0.25 + 0.7 * best(a.samples, b.samples, (left, right) => Math.max(overlap(tableWords(left).heads, tableWords(right).heads), overlap(tableWords(left).firsts, tableWords(right).firsts)));
			default: {
				const heading = best(a.heads, b.heads, (left, right) => {
					// "[Browser]" in a template and "{browser.name} {browser.version}"
					// in its copies head the same part.
					if (left.pattern && right.pattern && (left.pattern === right.pattern || left.pattern.startsWith(`${right.pattern} {`) || right.pattern.startsWith(`${left.pattern} {`))) return 1;
					const same = likeLines(left.line, right.line);
					const topics = [left, right].map(head => words.topicOf(head.line.text));
					return topics[0] && topics[1] && topics[0].id === topics[1].id ? Math.max(same, 0.9) : topics[0] && topics[1] && topics[0].exact && topics[1].exact ? 0 : same;
				});
				if (heading >= 0.5) return heading;
				// A renamed section: the parts in it are still the same.
				const inside = overlap(bodyWords(a), bodyWords(b));
				return inside > 0.5 ? inside * 0.8 : 0;
			}
		}
	}

	function mergeNode(a, b) {
		const out = Object.assign({}, a);
		if (a.heads) out.heads = a.heads.concat(b.heads);
		if (a.kids) out.kids = mergeKids(a.kids, b.kids);
		if (a.samples) out.samples = a.samples.concat(b.samples);
		if (a.docs) { out.docs = unique(a.docs.concat(b.docs)); out.count = Math.max(a.count, b.count); out.foreign = a.foreign || b.foreign; out.sure = a.sure || b.sure; }
		if (a.t === 'section') out.newPage = a.newPage && b.newPage;
		return out;
	}

	// Two lists of parts as one, in an order both keep: the best alignment,
	// with each part of either that has no partner in its own place.
	const ALIGNED = 1000000;
	function mergeKids(a, b) {
		// Two very long lists are lined up a stretch at a time, or the page
		// would run out of memory.
		if (a.length * b.length > ALIGNED && a.length > 1 && b.length > 1) {
			const [left, right] = [a, b].map(kids => Math.floor(kids.length / 2));
			return mergeKids(a.slice(0, left), b.slice(0, right)).concat(mergeKids(a.slice(left), b.slice(right)));
		}
		const rows = a.length + 1;
		const columns = b.length + 1;
		const score = Array.from({ length: rows }, () => new Float64Array(columns));
		const like = a.map(left => b.map(right => likeness(left, right)));
		for (let i = rows - 2; i >= 0; i--) {
			for (let j = columns - 2; j >= 0; j--) {
				score[i][j] = Math.max(score[i + 1][j], score[i][j + 1], like[i][j] > 0 ? like[i][j] + score[i + 1][j + 1] : 0);
			}
		}
		const out = [];
		let i = 0;
		let j = 0;
		while (i < a.length || j < b.length) {
			if (i < a.length && j < b.length && like[i][j] > 0 && score[i][j] === like[i][j] + score[i + 1][j + 1]) out.push(mergeNode(a[i++], b[j++]));
			else if (i < a.length && (j >= b.length || score[i][j] === score[i + 1][j])) out.push(a[i++]);
			else out.push(b[j++]);
		}
		return out;
	}

	/* Whether a list goes through the findings: each item is about one, by
	   its name or, where the line before says what the list gives, by the
	   short form people use ("Map" for "Map has no text alternative"). */
	// The findings a report sets out one by one, and how severe each is.
	function nameFindings(tree, doc) {
		doc.graded = new Map();
		if (doc.template) return;
		const see = sample => {
			const name = sample.bind['finding.name'] && plain(sample.bind['finding.name']);
			if (!name) return;
			doc.findings.add(name);
			const lines = sample.line ? splitLine(sample.line) : sample.items || (sample.rows && isPairs(sample) ? sample.rows.map(row => ({ segs: [{ text: `${cellLine(row[0]).text}: ${cellLine(row[1]).text}` }] })) : []);
			const stated = lines.map(labelled).find(pair => pair && words.valuesFor(pair.label, ['finding'])[0] === 'finding.severity');
			const severity = sample.bind['severity.name'] || (stated && stated.rest.text);
			if (severity || !doc.graded.has(name)) doc.graded.set(name, severity ? plain(severity) : null);
		};
		(function walk(kids) {
			kids.forEach(kid => { (kid.samples || []).concat(kid.heads || []).forEach(see); if (kid.kids) walk(kid.kids); });
		}(tree));
	}
	const shortens = (label, name) => {
		const said = wordsOf(label).filter(word => word.length > 2);
		return !!said.length && said.filter(word => wordsOf(name).some(other => other.slice(0, 5) === word.slice(0, 5))).length * 2 >= said.length;
	};
	function aboutFindings(sample, led) {
		const pairs = sample.items.map(labelled);
		const known = Array.from(sample.doc.findings);
		if (known.length && sample.items.length && sample.items.every(line => sample.doc.findings.has(plain(line.text)))) return true;
		if (!known.length || !pairs.length || !pairs.every(pair => pair && pair.rest.text.trim())) return false;
		if (pairs.every(pair => sample.doc.findings.has(plain(pair.label)))) return true;
		return !!led && pairs.filter(pair => known.some(name => shortens(pair.label, name))).length * 2 > pairs.length;
	}

	// ---- settling ----

	// The one reason to ask about places open for different ones.
	const reasonFor = places => ['varies', 'names-client'].find(reason => places.some(place => place.reason === reason)) || places[0].reason;

	const TERMS = Object.keys(VALUES);
	const isOptional = value => !!(VALUES[value] || {}).optional;

	function settler(docs, answers, contract) {
		const templates = docs.filter(doc => doc.template);
		const reports = docs.filter(doc => !doc.template);
		const hasTemplate = !!templates.length;
		const questions = new Map();
		const info = new WeakMap();
		const notes = [];
		const note = (id, at) => { if (!notes.some(entry => entry.id === id && entry.at === at)) notes.push({ id, at }); };
		const clear = new Map();
		const different = (a, b) => {
			const key = `${docs.indexOf(a)}:${docs.indexOf(b)}`;
			if (!clear.has(key)) clear.set(key, differentClients(a, b));
			return clear.get(key);
		};
		const clearlyShared = list_ => list_.length > 1 && list_.some(a => list_.some(b => a !== b && different(a, b)));
		const names = reports.map(namesOf);
		const namesSomeone = text => names.some(known => mentions(known, text));
		const origin = samples => unique(samples.map(sample => sample.doc.id));
		// What a report's own part says, as { doc, text } in structure text.
		const says = (sample, lines) => ({ doc: sample.doc, text: literal(lines.join('\n')) });
		const saidIn = sample => says(sample, sample.line ? [sample.line.text]
			: sample.items ? sample.items.map(line => line.text)
				: sample.rows ? sample.rows.map(row => rowText(row.map(cell => cellLine(cell).text)))
					: [sample.caption ? sample.caption.text : sample.alt || '']);
		const saidInSection = head => says(head, [head.line.text].concat(head.body()));
		/* `said` as one entry for each different wording, with the documents
		   that have it, the template's first and then in the documents' order. */
		function wordingsOf(said) {
			const out = [];
			templates.concat(reports).forEach(doc => {
				const text = unique(said.filter(entry => entry.doc === doc).map(entry => entry.text.trim())).filter(Boolean).join('\n');
				if (!text) return;
				const same = out.find(entry => entry.text.replace(/\s+/g, ' ') === text.replace(/\s+/g, ' '));
				if (same) same.from.push(doc.id);
				else out.push({ from: [doc.id], text });
			});
			return out;
		}
		// Neighbouring passages as one per document, so words that a document
		// repeats from one passage to the next stay repeated.
		const together = passages => docs.map(doc => ({
			doc,
			text: flat(passages.map(said => unique(said.filter(entry => entry.doc === doc).map(entry => entry.text)))).join('\n'),
		}));
		// Questions the gaps of the line being read have raised, for the part
		// the line goes into: its words rest on all of them.
		let asks = [];
		const taken = () => asks.splice(0);
		const mark = (part, settled, question, samples, item) => { info.set(part, { settled, question: question || null, item: item || null, asks: taken(), from: origin(samples || []) }); return part; };

		/* A part the documents don't settle. `choices` is the likeliest first,
		   each { id, parts } with `parts` giving the structure parts it makes;
		   `fallback` is what stands until it is answered. Where the question is
		   about a `whole` part, any other part of a report Auditpad fills in can
		   answer it too, and the question lists those in `also`. `said` holds
		   what each report says there, where that can differ from `text`, and
		   `keepsFirst` marks a 'fixed' that holds the first report's words
		   alone. */
		function open(ctx, samples, { key, reason, choices, fallback, text, id, whole, said, keepsFirst }) {
			const given = own(answers, key) ? answers[key] : null;
			// Inside a part that is itself the question, its gaps wait for it.
			if (ctx.quiet && !given) return { settled: false, question: ctx.quiet, parts: (fallback ? fallback() : []).map(part => mark(part, false, ctx.quiet, samples)) };
			const wider = whole ? others(ctx) : [];
			const fit = unique(choices.map(choice => choice.id));
			const item = { id: id || ctx.path.join(' > '), at: ctx.path.slice(), text: String(text || '').slice(0, 400), from: origin(samples), wordings: wordingsOf(said || []), reason, choices: fit, also: unique(wider.map(choice => choice.id)).filter(entry => !fit.includes(entry)), settled: false };
			if (!item.wordings.length && text) item.wordings.push({ from: item.from, text: String(text) });
			item.keepsFirst = !!keepsFirst && item.wordings.length > 1 && fit.includes('fixed');
			let question = questions.get(key);
			if (!question) questions.set(key, question = { key, choices: [], items: [], weight: 0 });
			fit.forEach(entry => { if (!question.choices.includes(entry)) question.choices.push(entry); });
			const taken = new Set(question.items.map(entry => entry.id));
			let name = item.id;
			for (let n = 2; taken.has(name); n++) name = `${item.id} (${n})`;
			item.id = name;
			question.items.push(item);
			question.weight += 1;
			const answer = given && given.items ? (own(given.items, item.id) ? given.items[item.id] : null) : given;
			if (answer) {
				if (answer.choice === 'text' && answer.text) {
					const written = mark({ kind: 'text', text: literal(answer.text) }, true, key, samples, item.id);
					info.get(written).written = true;
					item.settled = true;
					return { settled: true, answered: true, parts: [written] };
				}
				const choice = choices.concat(wider).find(entry => entry.id === answer.choice);
				if (choice) {
					item.settled = true;
					return { settled: true, answered: true, choice: choice.id, parts: choice.parts().map(part => mark(part, true, key, samples, item.id)) };
				}
			}
			return { settled: false, question: key, parts: (fallback ? fallback() : []).map(part => mark(part, false, key, samples, item.id)) };
		}
		const done = (samples, ...parts) => ({ settled: true, parts: parts.map(part => mark(part, true, null, samples)) });
		const markerPart = () => [{ kind: 'text', text: MARKER }];
		const leaveOut = { id: 'leave-out', parts: () => [] };
		const complete = { id: 'complete', parts: markerPart };
		const textChoice = value => ({ id: `value:${value}`, parts: () => [{ kind: 'text', text: token(value) }] });
		const blockChoice = block => ({ id: `block:${block}`, parts: () => [{ kind: 'block', block }] });
		const blockFits = (block, ctx) => !!block && (!BLOCKS[block].source || ctx.scope.includes(BLOCKS[block].source)) && (!BLOCKS[block].needsSeverity || !!contract.severity);
		const eachFinding = ctx => ({ id: 'repeat:finding', parts: () => [{ kind: 'repeat', over: 'finding', parts: ctx.level < 6 ? [{ kind: 'section', heading: '{finding.name}', parts: [{ kind: 'block', block: 'finding-details' }] }] : [{ kind: 'block', block: 'finding-details' }] }] });
		// Every part of a report Auditpad fills in that can stand where `ctx` is.
		const others = ctx => Object.keys(BLOCKS).filter(block => blockFits(block, ctx)).map(blockChoice)
			.concat(TERMS.filter(value => (!VALUES[value].source || ctx.scope.includes(VALUES[value].source)) && (contract.severity || !VALUES[value].needsSeverity)).map(textChoice))
			.concat(nests('finding', ctx.scope) ? [eachFinding(ctx)] : []);
		const topicChoices = ctx => {
			const out = [];
			if (ctx.hint) out.push(textChoice(ctx.hint));
			if (ctx.topic && blockFits(ctx.topic.block, ctx) && !ctx.hint) out.push(blockChoice(ctx.topic.block));
			if (ctx.topic && ctx.topic.id === 'summary') out.push(textChoice('summary.text'));
			if (ctx.topic && ctx.topic.id === 'findings' && nests('finding', ctx.scope)) out.push(eachFinding(ctx));
			return out;
		};
		const topicPart = ctx => (ctx.hint ? { kind: 'text', text: token(ctx.hint) } : ctx.topic && ctx.topic.id === 'summary' ? { kind: 'text', text: '{summary.text}' } : ctx.topic && blockFits(ctx.topic.block, ctx) ? { kind: 'block', block: ctx.topic.block } : null);

		// ---- the gaps in a template's line ----

		const valueIn = (name, ctx) => words.valuesFor(name, ctx.scope).filter(value => TERMS.includes(value) || /\.position$/.test(value))[0] || null;
		/* What a label's value is, with what stands or was written beside it:
		   "Issue" beside a title is the issue's name, not its number. */
		function besideLabel(label, slot, written, ctx) {
			const value = fitting(valueIn(label, ctx), slot && /^(?:https?:|www\.)/i.test(slot) ? [`https://${slot.replace(/^https?:\/*/i, '') || 'site'}`] : written);
			// "Problem" under a finding already named says what is wrong.
			if (value === 'finding.name' && ctx.named && written.length && !written.some(text => ctx.named.has(plain(text)))) return 'finding.description';
			if (value !== 'finding.position' || !/^(?:issue|finding|barrier|problem)$/.test(plain(label))) return value;
			const named = slot && valueIn(slot, ctx);
			if (named && named.startsWith('finding.')) return named;
			return written.length ? (written.every(text => /\d/.test(text) && wordsOf(text).length < 3) ? value : 'finding.name') : value;
		}
		/* A value as structure text. A reference such as "ISS-01" keeps the
		   letters in front of its number. */
		function shownAs(value, slot, written) {
			if (!/\.position$/.test(value)) return token(value);
			const examples = (slot ? [slot] : written || []).map(text => /^([A-Z]{1,6}[-\u2013]?)\d+$/.exec(text.trim()));
			const prefix = examples.length && examples.every(Boolean) && unique(examples.map(match => match[1])).length === 1 ? examples[0][1] : '';
			return `${prefix}${token(value)}`;
		}
		// What copies wrote in a gap, where their own details say what it is.
		function seenAs(filled, ctx) {
			const found = filled.map(({ sample, text }) => {
				const entries = Object.entries(sample.bind).concat(sample.doc.details.map(entry => [entry.value, entry.text]));
				const hit = entries.find(([, value]) => plain(value) === plain(text));
				return hit ? hit[0] : null;
			});
			const named = unique(found);
			return filled.length && named.length === 1 && named[0] && (named[0] === 'client' || !ctx.scope.length || TERMS.includes(named[0])) ? named[0] : null;
		}
		/* One gap as structure text: { text, settled }. An unknown one is one
		   question however many lines hold it. */
		function fill(slot, ctx, samples, index, line) {
			const direct = valueIn(slot.slot, ctx) || (slot.prompt && slot.prompt !== slot.slot ? valueIn(slot.prompt, ctx) : null);
			const isClient = words.isClient(slot.slot);
			if (direct && !isClient && !words.isDate(slot.slot)) return { text: shownAs(direct, slot.slot), settled: true };
			const filled = samples.filter(sample => !sample.doc.template && sample.line).map(sample => { const gaps = gapsFilled(line, sample.line.text); return gaps ? { sample, text: gaps[index] } : null; }).filter(Boolean);
			const seen = isClient ? 'client' : seenAs(filled, ctx);
			if (seen && seen !== 'client') return { text: token(seen), settled: true };
			const date = words.isDate(slot.slot);
			const values = isClient || seen === 'client' ? ['project.title'] : date ? ['audit.testingDate', 'audit.issued', 'audit.month'] : ctx.hint ? [ctx.hint] : [];
			const shown = literal(slot.shown);
			const key = isClient || seen === 'client' ? 'gap:client' : `gap:${plain(slot.slot) || ctx.path.map(plain).join('/')}`;
			const reason = isClient || seen === 'client' ? 'no-client-value' : date ? 'which-date' : 'unknown-gap';
			const kept = { id: 'fixed', parts: () => [{ kind: 'text', text: shown }] };
			const dropped = { id: 'leave-out', parts: () => [{ kind: 'text', text: ' ' }] };
			const result = open(ctx, samples, {
				key, reason, text: line.text,
				choices: values.concat(words.broader(slot.slot) || []).map(textChoice).concat(words.isInstruction(slot.slot) ? [dropped, kept] : [kept, dropped]),
				fallback: () => [{ kind: 'text', text: shown }],
			});
			return { text: result.parts[0].text.trim() ? result.parts[0].text : '', settled: result.settled, question: result.question || key, ask: { question: key, item: info.get(result.parts[0]).item } };
		}
		function fillLine(line, ctx, samples) {
			let settled = true;
			let question = null;
			let index = -1;
			const raised = taken();
			const text = line.segs.map(seg => {
				if (seg.slot === undefined) return literal(seg.text);
				index += 1;
				const filled = fill(seg, ctx, samples, index, line);
				if (!filled.settled) { settled = false; question = question || filled.question; }
				if (filled.ask) raised.push(filled.ask);
				return filled.text;
			}).join('');
			asks = raised;
			return { text: text.trim(), settled, question };
		}

		// A report's line with its own details, and the items of the repeats
		// around it, as values.
		function tokenise(text, sample, ctx) {
			const known = Object.entries(sample.bind).filter(([value]) => TERMS.includes(value) && !isOptional(value)).map(([value, shown]) => ({ value, text: shown }))
				.concat(sample.doc.details.filter(entry => entry.stated || !/\.(target|version|summary|text)$/.test(entry.value)))
				.filter(entry => String(entry.text).trim().length > 3)
				.sort((a, b) => b.text.length - a.text.length);
			let out = [{ text }];
			known.forEach(entry => {
				if (entry.value !== 'client' && !ctx.allowed(entry.value)) return;
				const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(entry.text)}(?![\\p{L}\\p{N}])`, 'giu');
				out = flat(out.map(piece => {
					if (piece.value) return [piece];
					const parts = [];
					let from = 0;
					Array.from(piece.text.matchAll(pattern)).forEach(match => {
						if (match.index > from) parts.push({ text: piece.text.slice(from, match.index) });
						parts.push({ value: entry.value });
						from = match.index + match[0].length;
					});
					parts.push({ text: piece.text.slice(from) });
					return parts.filter(entry_ => entry_.value || entry_.text);
				}));
			});
			return out.map(piece => (piece.value ? token(piece.value) : literal(piece.text))).join('').trim();
		}
		const onlyTokens = text => !!tokensIn(text).length && !/[\p{L}\p{N}]/u.test(text.replace(TOKENS, ''));

		/* Words reports alone give. The same words from clearly different
		   clients are offered as fixed; anything else is a question. `texts`
		   are one reading of the words from each sample. */
		function fromReports(ctx, samples, texts, make, offers) {
			const same = unique(texts.map(text => text.replace(/\s+/g, ' ')));
			const docsHere = unique(samples.map(sample => sample.doc));
			const first = texts[0];
			const hasClient = /\{client\}/.test(first);
			const named = hasClient || namesSomeone(first);
			const fixed = { id: 'fixed', parts: () => make(first) };
			if (same.length === 1 && onlyTokens(first) && !hasClient) return done(samples, ...make(first));
			if (same.length === 1 && clearlyShared(docsHere) && !named) {
				return open(ctx, samples, { key: 'shared-text', reason: 'shared', text: samples[0].line ? samples[0].line.text : first, choices: [fixed, complete, leaveOut], fallback: markerPart });
			}
			const varies = same.length > 1;
			const topic = topicChoices(ctx);
			// A summary is written afresh each time. Other prose that varies may
			// still be the organisation's own, which a block would replace.
			if (varies && topicPart(ctx) && (ctx.hint || (docsHere.length > 1 && ctx.topic.id === 'summary'))) return done(samples, topicPart(ctx));
			if (varies && ctx.scope[ctx.scope.length - 1] === 'browser' && ctx.inCustomisation) return done(samples, { kind: 'text', text: '{browser.customisationResult}' });
			if (!varies && ctx.hint && ctx.strongHint) return done(samples, topicPart(ctx));
			const inFinding = ctx.scope[ctx.scope.length - 1] === 'finding' && !ctx.hint;
			if (inFinding && ctx.described) return done(samples, { kind: 'text', text: '{finding.description}' });
			const values = inFinding ? ['finding.description', 'finding.recommendation', 'finding.scope'].map(textChoice)
				: ctx.scope[ctx.scope.length - 1] === 'page' && !ctx.hint ? [textChoice('page.reason')]
					: ctx.scope[ctx.scope.length - 1] === 'browser' && !ctx.hint ? [textChoice('browser.customisationResult')] : [];
			return {
				region: {
					reason: varies ? 'varies' : named ? 'names-client' : 'unproven', samples, text: first,
					said: samples.map((sample, index) => ({ doc: sample.doc, text: texts[index] })),
					choices: (offers || []).concat(topic, values, varies || named ? [complete, leaveOut] : [fixed, complete, leaveOut]),
				},
			};
		}

		// ---- each kind of leaf ----

		const split = samples => ({ fromTemplate: samples.filter(sample => sample.doc.template), fromReports: samples.filter(sample => !sample.doc.template) });
		const extra = (ctx, samples, text, parts) => {
			// What every copy wrote filled the gap. A passage only one of them
			// has may be a part of its own, unless it says there is nothing.
			const alone = ctx.absorbs === 'gap' && reports.length > 1 && origin(samples).length === 1 && !words.isNone(text);
			const picture = samples.some(sample => sample.alt !== undefined);
			if (ctx.absorbs && !alone && !picture) return { settled: true, parts: [] };
			const proven = clearlyShared(unique(samples.map(sample => sample.doc))) && !namesSomeone(text) && parts;
			// Its own question, so it never takes the place, and with it the
			// answer, of an item the section's other question already holds.
			const key = `extra${ctx.absorbs && !picture ? '-beside-gap' : ''}:${ctx.path.map(plain).join('/')}`;
			return open(ctx, samples, { key, reason: 'only-in-copies', whole: true, text, said: samples.map(saidIn), keepsFirst: true, choices: [leaveOut, complete].concat(proven ? [{ id: 'fixed', parts }] : []), fallback: () => [] });
		};

		const writtenBeside = (sample, label) => {
			const lines = sample.line ? splitLine(sample.line) : sample.items || [];
			const found = lines.map(labelled).find(pair => pair && plain(pair.label) === plain(label));
			return found ? found.rest.text : null;
		};
		// Whether lines standing in the same place in each report are one line.
		const sameLabels = perSample => perSample.every(lines => lines.length === perSample[0].length && lines.every((line, index) => {
			const [here, first] = [labelled(line), labelled(perSample[0][index])];
			return !!here === !!first && (!here || plain(here.label) === plain(first.label));
		}));
		function oneLine(line, samples, ctx) {
			// "Label: gap" or "Label: what was written", by its label.
			const pair = labelled(line);
			if (!pair) return null;
			const gap = onlySlot(pair.rest);
			const value = besideLabel(pair.label, gap && gap.slot, line.template ? [] : samples.map(sample => writtenBeside(sample, pair.label)).filter(Boolean), ctx);
			if (gap || (!blank(line) && !pair.rest.text.trim()) || !line.template) {
				const named = gap && gap.slot ? valueIn(gap.slot, ctx) : null;
				const chosen = named && !words.isClient(gap.slot) && named !== value && !(value && value.split('.')[0] !== named.split('.')[0]) ? (value || named) : value || named;
				if (chosen && !words.isClient(pair.label) && !words.isDate(pair.label)) return { text: `${literal(pair.label)}${pair.join}${shownAs(chosen, gap && gap.slot, line.template ? [] : samples.map(sample => writtenBeside(sample, pair.label)).filter(Boolean))}`, settled: true };
			}
			return null;
		}

		function settleText(kid, ctx) {
			const { fromTemplate: blanks, fromReports: copies } = split(kid.samples);
			if (blanks.length) {
				const sample = blanks[0];
				const line = sample.line;
				const gap = onlySlot(line);
				if (words.isNote(gap ? gap.slot : line.text)) { note('instruction-left-out', ctx.path.join(' > ')); return { settled: true, parts: [] }; }
				if (gap) {
					if (words.isPicture(gap.slot) || words.isPicture(gap.prompt)) return settleImage({ t: 'image', samples: [Object.assign({}, sample, { alt: gap.slot, caption: null })] }, ctx);
					const listed = /^(?:please\s+)?list\b/i.test(gap.slot) && words.sourceIn(gap.slot);
					if (listed && nests(listed, ctx.scope) && !topicPart(ctx)) return done(kid.samples, { kind: 'list', over: listed, items: [token(`${listed}.name`)] });
					const value = !words.isClient(gap.slot) && !words.isDate(gap.slot) && valueIn(gap.slot, ctx);
					const deep = value && VALUES[value] && VALUES[value].source;
					if (value && (deep || !ctx.topic || !ctx.topic.block || ctx.topic.id === 'summary' || !words.isInstruction(gap.slot))) return done(kid.samples, { kind: 'text', text: token(value) });
					if (topicPart(ctx)) return Object.assign(done(kid.samples, topicPart(ctx)), { filled: true });
					if (ctx.inCustomisation && ctx.scope.includes('browser')) return done(kid.samples, { kind: 'text', text: '{browser.customisationResult}' });
					if (ctx.topic && ctx.topic.id === 'findings') return { region: { reason: 'placeholder', samples: kid.samples, text: line.text, choices: topicChoices(ctx).concat([complete, leaveOut]), keep: () => [{ kind: 'text', text: literal(line.text) }] } };
				}
				const lines = splitLine(line);
				const scale = ownScale(lines, kid.samples, ctx, () => [{ kind: 'text', text: literal(line.text) }]);
				if (scale) return scale;
				const marked = lines.map(entry => oneLine(Object.assign(entry, { template: true }), kid.samples, ctx) || fillLine(entry, ctx, lines.length === 1 ? kid.samples : []));
				const text = marked.map(entry => entry.text).filter(Boolean).join('\n');
				const unsettled = marked.find(entry => !entry.settled);
				const make = () => (text ? [{ kind: 'text', text }] : []);
				if (unsettled) return { settled: false, parts: make().map(part => mark(part, false, unsettled.question, kid.samples)) };
				if (!slotsOf(line).length && !lines.some(entry => labelled(entry))) {
					const kept = copies.filter(copy => plain(copy.line.text) === plain(line.text) || overlap(lineFacts(copy.line).words, lineFacts(line).words) > 0.6);
					const others = unique(copies.map(copy => plain(copy.line.text)));
					const guidance = words.isInstruction(line.text);
					if (copies.length && !kept.length && (guidance || others.length > 1 || topicPart(ctx))) {
						if (topicPart(ctx)) return Object.assign(done(kid.samples, topicPart(ctx)), { filled: true });
						return { region: { reason: 'replaced', samples: kid.samples, said: kid.samples.map(saidIn), text: line.text, choices: topicChoices(ctx).concat([{ id: 'fixed', parts: make }, complete, leaveOut]), keep: make, filled: true } };
					}
					const same = copies.filter(copy => plain(copy.line.text) === plain(line.text));
					const reworded = copies.length > 1 && !same.length && others.length === 1 ? copies[0] : null;
					if (reworded && clearlyShared(unique(copies.map(copy => copy.doc))) && !namesSomeone(reworded.line.text)) {
						return open(ctx, kid.samples, { key: `reworded:${ctx.path.map(plain).join('/')}`, reason: 'copies-differ', whole: true, text: line.text, said: kid.samples.map(saidIn), choices: [{ id: 'fixed', parts: make }, { id: 'copies', parts: () => [{ kind: 'text', text: literal(reworded.line.text) }] }, leaveOut], fallback: make });
					}
					if (guidance && !copies.length) {
						return { region: { reason: 'instruction', samples: kid.samples, text: line.text, choices: topicChoices(ctx).concat([{ id: 'fixed', parts: make }, complete, leaveOut]), keep: make } };
					}
				}
				return done(kid.samples, ...make());
			}
			if (hasTemplate) return extra(ctx, kid.samples, copies[0].line.text, () => [{ kind: 'text', text: literal(copies[0].line.text) }]);

			// Reports alone.
			if (copies.every(copy => copy.pattern)) {
				const patterns = copies.map(copy => copy.pattern);
				return done(copies, { kind: 'text', text: unique(patterns).sort((a, b) => patterns.filter(entry => entry === b).length - patterns.filter(entry => entry === a).length)[0] });
			}
			const perSample = copies.map(sample => splitLine(sample.line));
			const pairs = perSample[0].map(line => oneLine(line, copies, ctx));
			if (pairs.every(Boolean) && sameLabels(perSample)) return done(copies, { kind: 'text', text: pairs.map(entry => entry.text).join('\n') });
			const stated = ctx.scope[ctx.scope.length - 1] === 'criterion' ? unique(copies.map(sample => criterionLine(sample.line.text))) : [];
			if (stated.length === 1 && stated[0]) return done(copies, { kind: 'text', text: stated[0] });
			const scale = severityLines(copies, perSample, ctx);
			if (scale) return scale;
			if (perSample.every(lines => lines.every(line => labelled(line))) && (perSample[0].length > 1 || knownLabel(labelled(perSample[0][0]).label))) return labelledLines(copies, perSample, ctx);
			return fromReports(ctx, copies, copies.map(sample => tokenise(sample.line.text, sample, ctx)), text => [{ kind: 'text', text }]);
		}

		// A line that only states a criterion's level and result, as a pattern.
		function criterionLine(text) {
			const made = literal(text).replace(/\b(level\s*:?\s+)A{1,3}\b/i, '$1{criterion.level}')
				.replace(/\b((?:result|outcome|status|conformance)\s*:?\s+)(?:not met|met|pass(?:ed)?|fail(?:ed)?|not applicable|n\/a|not tested|partially (?:met|supports?)|supports?|does not support)\b/i, '$1{criterion.result}');
			const rest = made.replace(TOKENS, ' ').replace(/\b(?:level|result|outcome|status|conformance|wcag)\b/gi, ' ');
			return tokensIn(made).length && !/[\p{L}\p{N}]/u.test(rest) ? made : null;
		}

		/* "High: what it means" for each level. Auditpad's own levels are a list
		   it fills in; an organisation's own names are for it to choose. */
		function severityLines(copies, perSample, ctx) {
			if (!contract.severity || !nests('severity', ctx.scope)) return null;
			const found = perSample.map(lines => lines.map(line => { const pair = labelled(line); const item = pair && words.itemOf(pair.label); return item && item.over === 'severity' && pair.rest.text.trim() ? { item, pair } : null; }));
			if (!found.every(lines => lines.length > 2 && lines.every(Boolean))) return null;
			const list_ = () => ({ kind: 'list', over: 'severity', items: [`{severity.name}${found[0][0].pair.join}{severity.definition}`] });
			const foreign = found.some(lines => lines.some(entry => entry.item.foreign));
			const texts = unique(perSample.map(lines => lines.map(line => plain(line.text)).join('|')));
			const keep = texts.length === 1 && clearlyShared(unique(copies.map(copy => copy.doc))) && !namesSomeone(texts[0]);
			const own_ = () => [{ kind: 'list', items: perSample[0].map(line => literal(line.text)) }];
			if (!foreign && !keep) return { region: { reason: 'severity-scale', samples: copies, said: copies.map(saidIn), text: copies[0].line ? copies[0].line.text : texts[0], choices: [{ id: 'repeat:severity', parts: () => [list_()] }, complete, leaveOut] } };
			return open(ctx, copies, {
				key: foreign ? 'severity-names' : `part:${ctx.path.map(plain).join('/')}`, reason: foreign ? 'severity-names' : 'severity-scale', text: perSample[0].map(line => line.text).join('\n'), said: copies.map(saidIn),
				choices: [{ id: foreign ? 'fettle-names' : 'repeat:severity', parts: () => [list_()] }].concat(keep ? [{ id: foreign ? 'own-names' : 'fixed', parts: own_ }] : [], [complete, leaveOut]), fallback: markerPart,
			});
		}

		// The same in a template, whose definitions are already its own.
		function ownScale(lines, samples, ctx, keep) {
			if (!contract.severity || !nests('severity', ctx.scope) || lines.length < 3) return null;
			const found = lines.map(line => { const pair = labelled(line); const item = pair && !slotsOf(line).length && words.itemOf(pair.label); return item && item.over === 'severity' && pair.rest.text.trim() ? { item, pair } : null; });
			if (!found.every(Boolean) || !found.some(entry => entry.item.foreign)) return null;
			return open(ctx, samples, {
				key: 'severity-names', reason: 'severity-names', text: found.map(entry => entry.pair.label).join(', '),
				choices: [{ id: 'own-names', parts: keep }, { id: 'fettle-names', parts: () => [{ kind: 'list', over: 'severity', items: [`{severity.name}${found[0].pair.join}{severity.definition}`] }] }], fallback: keep,
			});
		}

		// "Label: value" lines in reports, each settled by its own label.
		function labelledLines(copies, perSample, ctx) {
			const entries = [];
			perSample.forEach((lines, at) => lines.forEach(line => {
				const pair = labelled(line);
				const entry = entries.find(found => plain(found.label) === plain(pair.label));
				if (entry) entry.written.push({ sample: copies[at], text: pair.rest.text });
				else entries.push({ label: pair.label, join: pair.join, line, written: [{ sample: copies[at], text: pair.rest.text }] });
			}));
			let question = null;
			const texts = entries.map(entry => {
				const value = oneLine(entry.line, copies, ctx);
				if (value) return value.text;
				const docsHere = unique(entry.written.map(found => found.sample.doc));
				const client = words.isClient(entry.label);
				const date = words.isDate(entry.label);
				const shared = clearlyShared(docsHere);
				const same = shared && unique(entry.written.map(found => plain(found.text))).length === 1 && !namesSomeone(entry.written[0].text);
				const result = open(Object.assign({}, ctx, { path: ctx.path.concat(entry.label) }), entry.written.map(found => found.sample), {
					key: client ? 'gap:client' : date ? 'gap:date' : same ? 'shared-text' : `row:${plain(entry.label)}`,
					reason: client ? 'no-client-value' : date ? 'which-date' : same ? 'shared' : 'unknown-label', text: entry.line.text,
					said: entry.written.map(found => says(found.sample, [`${entry.label}${entry.join}${found.text}`])),
					choices: (same ? [{ id: 'fixed', parts: () => [{ kind: 'text', text: literal(entry.written[0].text) }] }] : []).concat((client ? ['project.title'] : date ? ['audit.testingDate', 'audit.issued', 'audit.month'] : words.broader(entry.label) ? [words.broader(entry.label)] : []).map(textChoice), [complete, leaveOut]),
					fallback: markerPart,
				});
				if (!result.settled) question = question || result.question;
				if (!result.parts.length) return null;
				if (shared || knownLabel(entry.label)) return `${literal(entry.label)}${entry.join}${result.parts[0].text}`;
				// A label nobody recognises may name the client. Words written
				// for the line stand for all of it.
				if (info.get(result.parts[0]).written) return result.parts[0].text;
				return result.parts[0].text === MARKER ? MARKER : `${MARKER}${entry.join}${result.parts[0].text}`;
			}).filter(text => text !== null);
			return { settled: !question, parts: texts.length ? [mark({ kind: 'text', text: texts.join('\n') }, !question, question, copies)] : [] };
		}

		function listSource(sample, ctx) {
			const items = sample.items.map(line => words.itemOf(line.text));
			const over = items[0] && items[0].over;
			if (over && nests(over, ctx.scope) && over !== 'finding' && items.every(item => item && item.over === over)) return { over, pattern: items[0].pattern };
			const pairs = sample.items.map(labelled);
			if (nests('finding', ctx.scope) && (ctx.perRow || aboutFindings(sample, ctx.leadIn))) {
				if (!pairs.every(pair => pair && pair.rest.text.trim())) return { over: 'finding', pattern: '{finding.name}', some: !ctx.scope.length, where: true };
				const code = pairs.every(pair => /\d/.test(pair.label) && wordsOf(pair.label).length < 3);
				const rest = code ? 'finding.name' : ctx.leadIn || null;
				return { over: 'finding', pattern: rest ? `${code ? '{finding.position}' : '{finding.name}'}${pairs[0].join}${token(rest)}` : null, some: !ctx.scope.length };
			}
			if (((ctx.topic && ctx.topic.id === 'sample') || ctx.lists === 'page') && nests('page', ctx.scope)) {
				// The separator every item has splits a page's name from the rest.
				const by = [/^(.+?)(\s+[\u2013-]\s+)(.+)$/, /^(.+?)(\s+\()(.+)\)$/, /^(.+?)(:\s+)(.+)$/, /^(.+?)(,\s+)(.+)$/].map(pattern => sample.items.map(line => pattern.exec(line.text))).find(found => found.every(Boolean));
				if (!by) return { over: 'page', pattern: '{page.name}' };
				const address = by.every(match => /^(?:https?:\/\/|www\.|\/)/i.test(match[3]));
				return { over: 'page', pattern: `{page.name}${by[0][2]}${address ? '{page.address}' : '{page.reason}'}${/\(/.test(by[0][2]) ? ')' : ''}` };
			}
			return null;
		}

		/* The severities whose findings a list names, where every report lists
		   all of those and none of the rest: empty for every finding, null
		   where no such rule holds. */
		function mostSevere(copies) {
			if (copies.length < 2 || !copies.every(sample => sample.doc.graded && sample.doc.graded.size)) return null;
			const listed = copies.map(sample => new Set(sample.items.map(line => plain(line.text))));
			if (copies.every((sample, index) => listed[index].size === sample.doc.graded.size)) return [];
			const levels = Array.isArray((contract.severity || {}).levels) ? contract.severity.levels : [];
			const ids = new Map(levels.map(level => [plain(level.label), level.id]));
			const named = unique(flat(copies.map((sample, index) => Array.from(listed[index]).map(name => sample.doc.graded.get(name)))));
			if (!named.length || !named.every(name => ids.has(name))) return null;
			const holds = copies.every((sample, index) => Array.from(sample.doc.graded).every(([name, severity]) => severity && listed[index].has(name) === named.includes(severity)));
			return holds ? levels.filter(level => named.includes(plain(level.label))).map(level => level.id) : null;
		}

		function settleList(kid, ctx) {
			const { fromTemplate: blanks, fromReports: copies } = split(kid.samples);
			const ordered = sample => (sample.ordered ? { ordered: true } : {});
			if (blanks.length) {
				const sample = blanks[0];
				const gapped = sample.items.filter(line => slotsOf(line).length);
				if (gapped.length && sample.items.every(line => slotsOf(line).length || /^(?:\.{3}|\u2026)$/.test(line.text.trim()))) {
					// Every item a gap of the same thing is one item for each.
					const bare = sample.items.every(line => !labelled(line));
					const order = unique((ctx.topic && ctx.topic.over ? [ctx.topic.over] : []).concat(words.sourceIn(gapped[0].text) || [], EVERY_SOURCE));
					for (const over of bare ? order : []) {
						if (!nests(over, ctx.scope)) continue;
						const inner = Object.assign({}, ctx, { scope: ctx.scope.concat(over) });
						const values = slotsOf(gapped[0]).map(slot => (words.isClient(slot.slot) ? null : words.valuesFor(slot.slot, inner.scope).find(value => value.startsWith(`${over}.`))));
						if (values.every(Boolean) && values.some(value => /\.name$/.test(value)) && (values.length > 1 || words.sourceIn(gapped[0].text) === over || (ctx.topic && ctx.topic.over === over))) {
							let at = -1;
							return done(kid.samples, Object.assign({ kind: 'list', over, items: [gapped[0].segs.map(seg => (seg.slot !== undefined ? token(values[at += 1]) : literal(seg.text))).join('')] }, ordered(sample)));
						}
					}
					const kinds = bare ? gapped.map(line => { const gap = onlySlot(line); return gap && words.slotItem(gap.slot); }) : [];
					if (kinds.length && kinds.every(kind => kind && nests(kind.over, ctx.scope))) {
						return done(kid.samples, ...unique(kinds.map(kind => kind.over)).map(over => Object.assign({ kind: 'list', over, items: [kinds.find(kind => kind.over === over).text] }, ordered(sample))));
					}
					if (sample.items.every(blank) && topicPart(ctx) && !slotsOf(gapped[0]).some(slot => valueIn(slot.slot, ctx))) return Object.assign(done(kid.samples, topicPart(ctx)), { filled: true });
				}
				if (!gapped.length && copies.length && !copies.some(copy => overlap(itemWords(copy), itemWords(sample)) > 0.5)) {
					const make = () => [Object.assign({ kind: 'list', items: sample.items.map(line => literal(line.text)) }, ordered(sample))];
					if (topicPart(ctx)) return Object.assign(done(kid.samples, topicPart(ctx)), { filled: true });
					return { region: { reason: 'replaced', samples: kid.samples, said: kid.samples.map(saidIn), text: sample.items.map(line => line.text).join('\n'), choices: topicChoices(ctx).concat([{ id: 'fixed', parts: make }, complete, leaveOut]), keep: make, filled: true } };
				}
				const scale = ownScale(sample.items, kid.samples, ctx, () => [Object.assign({ kind: 'list', items: sample.items.map(line => literal(line.text)) }, ordered(sample))]);
				if (scale) return scale;
				const items = sample.items.map(line => oneLine(Object.assign({}, line, { template: true }), [], ctx) || fillLine(line, ctx, []));
				const unsettled = items.find(item => !item.settled);
				const part = Object.assign({ kind: 'list', items: items.map(item => item.text).filter(Boolean) }, ordered(sample));
				return { settled: !unsettled, parts: part.items.length ? [mark(part, !unsettled, unsettled && unsettled.question, kid.samples)] : [] };
			}
			if (hasTemplate) return extra(ctx, kid.samples, copies[0].items.map(line => line.text).join('\n'), () => [Object.assign({ kind: 'list', items: copies[0].items.map(line => literal(line.text)) }, ordered(copies[0]))]);
			const sources = copies.map(sample => listSource(sample, ctx));
			const scale = severityLines(copies, copies.map(sample => sample.items), ctx);
			if (scale) return scale;
			if (sources.every(source => source && source.over === 'finding')) {
				const part = { kind: 'list', over: 'finding', items: [sources[0].pattern || '{finding.name}'] };
				if (sources.every(source => source.pattern && source.pattern === sources[0].pattern && !source.some)) return done(copies, Object.assign(part, ordered(copies[0])));
				const where = sources.every(source => source.where) && !ctx.scope.length && mostSevere(copies);
				if (where) return done(copies, Object.assign(part, where.length ? { where: { severity: where } } : {}, ordered(copies[0])));
				// Named findings chosen by hand: a structure can list them all or none.
				return { region: { reason: 'some-findings', samples: copies, said: copies.map(saidIn), text: copies[0].items.map(line => line.text).join('\n'), choices: [{ id: 'repeat:finding', parts: () => [Object.assign(part, ordered(copies[0]))] }, complete, leaveOut] } };
			}
			if (sources.every(source => source && source.over === sources[0].over)) {
				const pattern = sources.every(source => source.pattern === sources[0].pattern) ? sources[0].pattern : token(`${sources[0].over}.name`);
				return done(copies, Object.assign({ kind: 'list', over: sources[0].over, items: [pattern] }, ordered(copies[0])));
			}
			const items = copies[0].items.map(line => oneLine(line, copies, ctx));
			if (items.every(Boolean) && sameLabels(copies.map(sample => sample.items))) return done(copies, Object.assign({ kind: 'list', items: items.map(item => item.text) }, ordered(copies[0])));
			const texts = copies.map(sample => sample.items.map(line => tokenise(line.text, sample, ctx).replace(/\n/g, ' ')).join('\n'));
			return fromReports(ctx, copies, texts, text => [Object.assign({ kind: 'list', items: text.split('\n') }, ordered(copies[0]))]);
		}

		function imageRole(ctx, about) {
			if (ctx.scope.includes('finding')) return 'finding-screenshots';
			if (ctx.scope.includes('check')) return 'check-evidence';
			if (ctx.inCustomisation && ctx.scope.includes('browser')) return 'browser-customisation';
			if (ctx.inCustomisation && BEFORE.test(`${ctx.path[ctx.path.length - 1]} ${about}`)) return 'customisation-before';
			return null;
		}
		function settleImage(kid, ctx) {
			const { fromTemplate: blanks, fromReports: copies } = split(kid.samples);
			const sample = blanks[0] || copies[0];
			const caption = sample.caption && unnumbered(sample.caption);
			const role = imageRole(ctx, `${sample.alt || ''} ${caption ? caption.text : ''}`);
			const withCaption = image => {
				const part = { kind: 'image', image };
				if (!caption) return part;
				const texts = blanks.length ? [caption.segs.map(seg => { const value = seg.slot !== undefined && valueIn(seg.slot, ctx); return seg.slot === undefined ? literal(seg.text) : value ? token(value) : '\u0000'; }).join('').trim()]
					: unique(copies.filter(copy => copy.caption).map(copy => tokenise(copy.caption.text.replace(CAPTION, ''), copy, ctx)));
				const usable = texts.length === 1 && texts[0] && !/[\u0000\n]|\{client\}/.test(texts[0]) && !tokensIn(texts[0]).some(isOptional) && (blanks.length || onlyTokens(texts[0]) || (tokensIn(texts[0]).length && clearlyShared(unique(copies.map(copy => copy.doc))) && !namesSomeone(texts[0])));
				if (usable) part.caption = texts[0];
				else note('caption-left-out', ctx.path.join(' > '));
				return part;
			};
			if (role) return done(kid.samples, withCaption(role));
			if (hasTemplate && !blanks.length) return extra(ctx, kid.samples, sample.alt);
			const roles = Object.keys(IMAGES).filter(image => !IMAGES[image].source || ctx.scope.includes(IMAGES[image].source));
			return open(ctx, kid.samples, {
				key: `image:${ctx.path.map(plain).join('/')}`, reason: 'picture', text: caption ? caption.text : sample.alt, said: blanks.length ? null : copies.map(saidIn),
				choices: (ctx.inCustomisation ? roles.map(image => ({ id: `image:${image}`, parts: () => [{ kind: 'image', image }] })) : []).concat([leaveOut, complete], ctx.inCustomisation ? [] : roles.map(image => ({ id: `image:${image}`, parts: () => [{ kind: 'image', image }] }))),
				fallback: blanks.length ? () => [] : markerPart,
			});
		}

		// ---- tables ----

		const cellText = result => ({ kind: 'text', text: result || MARKER });

		function settlePairs(kid, ctx, sample) {
			const { fromTemplate: blanks, fromReports: copies } = split(kid.samples);
			const header = sample.header;
			const body = header ? sample.rows.slice(1) : sample.rows;
			const heads = header ? sample.rows[0].map(cell => cellLine(cell)) : null;
			const problems = [];
			// Labels that mostly name no value are a table of the reports' own
			// words, such as a glossary: one question, not one for each row.
			const unnamed = row => { const label = cellLine(row[0]).text; return !words.isClient(label) && !words.isDate(label) && !valueIn(label, ctx); };
			if (!blanks.length && body.length > 1 && body.filter(unnamed).length > body.length / 2) {
				const texts = copies.map(copy => copy.rows.map(row => row.map(cell => tokenise(cellLine(cell).text, copy, ctx)).join('\t')).join('\n'));
				const read = text => text.split('\n').map(row => row.split('\t').map(cell => [cellText(cell)]));
				const oneLineCells = copies.every(copy => copy.rows.every(row => row.every(cell => !/\n/.test(cellLine(cell).text))));
				if (oneLineCells) return fromReports(ctx, copies, texts, text => [{ kind: 'table', columns: heads ? read(text)[0].map(([cell], index) => ({ heading: cell.text === MARKER ? index ? COPY.value : COPY.label : cell.text })) : [{ heading: COPY.label }, { heading: COPY.value }], rows: read(text).slice(heads ? 1 : 0) }]);
			}
			if (!header) note('table-headings-added', ctx.path.join(' > '));
			const otherValues = label => copies.map(copy => { const row = copy.rows.find(entry => entry[0] && plain(cellLine(entry[0]).text) === plain(label)); return row ? { sample: copy, text: cellLine(row[1] || []).text } : null; }).filter(Boolean);
			const rows = body.map(row => {
				const label = cellLine(row[0]);
				const cell = cellLine(row[1]);
				const gap = onlySlot(cell);
				const pictures = row[1].some(node => node.t === 'image') || (gap && words.isPicture(gap.slot)) || (words.isPicture(label.text) && blank(cell));
				const at = Object.assign({}, ctx, { path: ctx.path.concat(label.text) });
				const left = mark({ kind: 'text', text: literal(label.text) }, true, null, kid.samples);
				const value = words.isClient(label.text) || words.isDate(label.text) ? null : besideLabel(label.text, gap && gap.slot, otherValues(label.text).map(entry => entry.text), ctx);
				if (pictures && imageRole(ctx, label.text)) {
					const text = value && cell.text.trim() && !gap ? [mark({ kind: 'text', text: token(value) }, true, null, kid.samples)] : [];
					return [[left], text.concat(mark({ kind: 'image', image: imageRole(ctx, label.text) }, true, null, kid.samples))];
				}
				// A template's filled cell is the organisation's own words.
				if (blanks.length && !blank(cell) && !(value && /^finding\.severity$/.test(value))) {
					const filled = fillLine(cell, at, []);
					const written = otherValues(label.text);
					const replaced = written.length && !written.some(entry => plain(entry.text) === plain(cell.text) || overlap(counted(entry.text), counted(cell.text)) > 0.6) && !slotsOf(cell).length;
					if (!replaced) {
						if (!filled.settled) problems.push(filled.question);
						return [[left], [mark(cellText(filled.text), filled.settled, filled.question, kid.samples)]];
					}
				}
				if (value) return [[left], [mark({ kind: 'text', text: shownAs(value, gap && gap.slot, otherValues(label.text).map(entry => entry.text)) }, true, null, kid.samples)]];
				if (gap && gap.slot && !words.isClient(label.text)) {
					const named = words.isClient(gap.slot) || words.isDate(gap.slot) ? null : valueIn(gap.slot, ctx);
					if (named) return [[left], [mark({ kind: 'text', text: token(named) }, true, null, kid.samples)]];
				}
				const client = words.isClient(label.text);
				const date = words.isDate(label.text);
				const written = otherValues(label.text);
				const seen = seenAs(written, ctx);
				const same = unique(written.map(entry => plain(entry.text)));
				const shared = !blanks.length && same.length === 1 && clearlyShared(unique(written.map(entry => entry.sample.doc))) && !namesSomeone(written[0].text);
				const known = knownLabel(label.text) || words.isKnownHeading(label.text);
				const result = open(at, kid.samples, {
					key: client ? 'gap:client' : date ? 'gap:date' : shared ? 'shared-text' : `row:${plain(label.text)}`,
					reason: client ? 'no-client-value' : date ? 'which-date' : shared ? 'shared' : 'unknown-label', text: `${label.text}: ${cell.text}`,
					said: blanks.length ? null : written.map(entry => says(entry.sample, [`${label.text}: ${entry.text}`])),
					choices: (shared ? [{ id: 'fixed', parts: () => [{ kind: 'text', text: literal(written[0].text.trim()) }] }] : [])
						.concat((client ? ['project.title'] : date ? ['audit.testingDate', 'audit.issued', 'audit.month'] : seen && seen !== 'client' ? [seen] : words.broader(label.text) ? [words.broader(label.text)] : []).map(textChoice), [complete, leaveOut]),
					fallback: markerPart,
				});
				if (!result.settled) problems.push(result.question);
				if (!result.parts.length) return null;
				// Reports only: a label nobody recognises may name the client.
				if (!blanks.length && !known && !clearlyShared(unique(copies.filter(copy => copy.rows.some(entry => entry[0] && plain(cellLine(entry[0]).text) === plain(label.text))).map(copy => copy.doc)))) left.text = MARKER;
				return [[left], result.parts];
			}).filter(Boolean);
			if (!rows.length) return { settled: true, parts: [] };
			const columns = (heads || []).map((line, index) => {
				const head = line.text.trim();
				if (index && heads[0].text.trim() && (slotsOf(line).length || !blanks.length)) {
					// The first row can hold a value too: "Issue" beside its name.
					const slot = onlySlot(line);
					const value = besideLabel(heads[0].text, slot && slot.slot, slot ? [] : [line.text], ctx) || (slot && valueIn(slot.slot, ctx));
					if (value && !isOptional(value)) return { heading: token(value) };
				}
				return { heading: head && !slotsOf(line).length && (blanks.length || knownLabel(head) || words.isKnownHeading(head)) ? literal(head) : index ? COPY.value : COPY.label };
			});
			return { settled: !problems.length, parts: [mark({ kind: 'table', columns: columns.length ? columns : [{ heading: COPY.label }, { heading: COPY.value }], rows }, true, null, kid.samples)] };
		}

		/* What a column holds where its table goes through `over`: structure
		   text, or null where nothing known does. */
		function columnText(heading, over, ctx, columns) {
			const name = heading.trim();
			const scope = ctx.scope.concat(over);
			const value = words.valuesFor(name, scope).find(entry => entry.startsWith(`${over}.`));
			const others = columns.filter(entry => entry !== heading).map(entry => words.valuesFor(entry, scope).find(found => found.startsWith(`${over}.`)));
			if (!name) return null;
			if (over === 'criterion' && value === 'criterion.name' && !others.includes('criterion.number')) return '{criterion.number} {criterion.name}';
			if (value === 'finding.position' && /^(issue|finding)$/i.test(name) && !others.includes('finding.name')) return '{finding.name}';
			if (over === 'browser' && /version/i.test(name) && value === 'browser.name' && !others.includes('browser.version')) return '{browser.name} {browser.version}';
			if (value === `${over}.name` && others.includes(value) && over === 'finding') return '{finding.description}';
			return value ? token(value) : /^(?:#|n[o\u00ba\u00b0]\.?|number)$/i.test(name) ? `{${over}.position}` : null;
		}

		function tableSource(sample, ctx) {
			const heads = sample.rows[0].map(cell => cellLine(cell).text);
			const body = sample.rows.slice(1);
			const firsts = body.map(row => words.itemOf(cellLine(row[0] || []).text)).filter(Boolean);
			const keyed = firsts.length && firsts.length >= body.length * 0.7 && firsts.every(item => item.over === firsts[0].over) ? firsts[0].over : null;
			// How many there are at each severity is a count, which nothing holds.
			if (heads.filter(head => (words.itemOf(head) || {}).over === 'severity').length > 1) return { keyed, best: null, scored: [] };
			const scored = EVERY_SOURCE.filter(over => nests(over, ctx.scope) && !(SOURCES[over].needsSeverity && !contract.severity)).map(over => {
				const texts = heads.map(head => columnText(head, over, ctx, heads)).map((text, index, all) => {
					if (text !== '{finding.name}' || sample.doc.template || all.includes('{finding.description}') || body.length < 2) return text;
					const written = body.map(row => cellLine(row[index] || []).text.trim());
					if (written.filter(entry => /^[^\n]+[^.\n]\n/.test(entry)).length > written.length / 2) return '{finding.name}\n{finding.description}';
					return written.filter(entry => /[.!?]$/.test(entry)).length > written.length / 2 ? '{finding.description}' : text;
				});
				const found = texts.filter(Boolean).length;
				const naming = texts.slice(0, 3).some(text => text && /\.(name|number|description)\}/.test(text));
				const bonus = (ctx.topic && ctx.topic.over === over ? 1.5 : 0) + (keyed === over ? 2 : 0) + (heads.some(head => words.sourceIn(head) === over && plain(head).split(' ').length < 4) ? 0.4 : 0);
				// A finding is told by what only a finding has.
				const own_ = over === 'finding' ? texts.filter(text => text && /finding\.(severity|recommendation|criteria)/.test(text)).length * 0.6 : 0;
				return { over, texts, found, score: naming || keyed === over ? found + bonus + own_ : 0 };
			}).sort((a, b) => b.score - a.score);
			const [first, second] = scored;
			if (!first || !first.score || first.found < Math.min(2, heads.length) && keyed !== first.over) return { keyed, best: null, scored };
			return { keyed, best: first, sure: !second || first.score - second.score >= 0.4, scored };
		}

		function settleTable(kid, ctx) {
			const { fromTemplate: blanks, fromReports: copies } = split(kid.samples);
			const sample = blanks[0] || copies.slice().sort((a, b) => b.rows.length - a.rows.length)[0];
			if (!sample.rows.length || !sample.rows[0].length) return { settled: true, parts: [] };
			if (hasTemplate && !blanks.length) return extra(ctx, kid.samples, headsOf(sample));
			if (isPairs(sample)) return settlePairs(kid, ctx, sample);
			const heads = sample.rows[0].map(cell => cellLine(cell).text.trim());
			const body = sample.rows.slice(1);
			const cells = flat(body.map(row => row.map(cellLine)));
			const empty = cells.filter(blank).length;
			const source = tableSource(sample, ctx);
			const at = ctx.path.join(' > ');
			const titled = heads.every(Boolean) && new Set(heads.map(plain)).size === heads.length;
			// A report's table with its own details, and the client, as values.
			const ownRows = () => {
				const read = cell => tokenise(cellLine(cell || []).text, sample, ctx);
				const heading = index => { const text = read(sample.rows[0][index]).replace(/\n/g, ' '); return tokensIn(text).some(value => value === 'client' || isOptional(value)) ? MARKER : text || `${COPY.label} ${index + 1}`; };
				return mark({ kind: 'table', columns: heads.map((head, index) => ({ heading: heading(index) })), rows: (titled || sample.header ? body : sample.rows).map(row => heads.map((head, index) => [mark(cellText(read(row[index])), true, null, kid.samples)])) }, true, null, kid.samples);
			};
			const fixedRows = quiet => {
				let settled = true;
				let question = null;
				const rows = (titled || sample.header ? body : sample.rows).map(row => heads.map((head, index) => {
					const filled = fillLine(cellLine(row[index] || []), quiet ? Object.assign({}, ctx, { quiet }) : ctx, []);
					if (!filled.settled) { settled = false; question = filled.question; }
					return [mark(cellText(filled.text), filled.settled, filled.question, kid.samples)];
				}));
				return { settled, question, part: { kind: 'table', columns: heads.map((head, index) => ({ heading: literal(head) || `${COPY.label} ${index + 1}` })), rows } };
			};
			if (blanks.length && body.length && empty < cells.length * 0.25) {
				// Rows a template already fills are its own, unless its copies
				// put something else there.
				const replaced = copies.length && !copies.some(copy => overlap(tableWords(copy).firsts, tableWords(sample).firsts) > 0.6);
				const levels = body.map(row => words.itemOf(cellLine(row[0] || []).text));
				if (!replaced && contract.severity && nests('severity', ctx.scope) && levels.length > 1 && levels.every(item => item && item.over === 'severity') && levels.some(item => item.foreign)) {
					return open(ctx, kid.samples, {
						key: 'severity-names', reason: 'severity-names', text: levels.map(item => item.bind['severity.name']).join(', '),
						choices: [{ id: 'own-names', parts: () => [fixedRows().part] }, { id: 'fettle-names', parts: () => [{ kind: 'table', over: 'severity', columns: [{ heading: literal(heads[0]) || COPY.label, parts: [{ kind: 'text', text: '{severity.name}' }] }, { heading: literal(heads[1] || '') || COPY.value, parts: [{ kind: 'text', text: '{severity.definition}' }] }] }] }],
						fallback: () => [fixedRows('severity-names').part],
					});
				}
				if (!replaced) { const made = fixedRows(); return { settled: made.settled, parts: [mark(made.part, made.settled, made.question, kid.samples)] }; }
			}
			if (!blanks.length) {
				const texts = copies.map(copy => copy.rows.map(row => row.map(cell => tokenise(cellLine(cell).text, copy, ctx)).join('\t')).join('\n'));
				const docsHere = unique(copies.map(copy => copy.doc));
				if (docsHere.length > 1 && unique(texts).length === 1 && !(source.best && ['page', 'finding', 'criterion'].includes(source.best.over))) {
					return fromReports(ctx, copies, texts, () => [ownRows()], source.best && source.sure && titled ? [{ id: `repeat:${source.best.over}`, parts: () => [over(source.best)] }] : []);
				}
			}
			const { best: chosen } = source;
			// A part of the report that fills its own table is the likelier
			// answer where nothing holds half of this one's columns or more.
			const ownTable = chosen && ctx.topic && !ctx.topic.over && blockFits(ctx.topic.block, ctx) && chosen.texts.filter((text, index) => !text && !words.isPicture(heads[index])).length >= heads.length / 2;
			if (!chosen || !source.sure || !titled || ownTable) {
				const key = `table:${ctx.path.map(plain).join('/')}:${heads.map(plain).join('|')}`;
				const make = () => [fixedRows().part];
				const options = source.scored.filter(entry => entry.score > 0).slice(0, 3).map(entry => ({ id: `repeat:${entry.over}`, parts: () => [over(entry)] }));
				return open(ctx, kid.samples, { key, reason: 'table', whole: true, text: heads.join(' | '), said: blanks.length ? null : copies.filter(copy => copy.rows.length).map(saidIn), choices: topicChoices(ctx).concat(titled ? options : [], blanks.length ? [{ id: 'fixed', parts: make }] : [], [complete, leaveOut]), fallback: blanks.length && titled ? () => [fixedRows(key).part] : markerPart });
			}
			// The criteria that failed are a choice of rows, and a structure
			// has no filter by result.
			if (chosen.over === 'criterion' && !blanks.length && Math.max(...copies.map(copy => copy.rows.length)) < 21 && !ctx.scope.length) {
				return open(ctx, copies, { key: `table:${ctx.path.map(plain).join('/')}:criteria`, reason: 'some-criteria', whole: true, text: heads.join(' | '), said: copies.map(saidIn), choices: [{ id: 'repeat:criterion', parts: () => [over(chosen)] }, blockChoice('conformance-table'), leaveOut], fallback: markerPart });
			}
			return done(kid.samples, over(chosen));

			// A template's cell can hold several gaps where its heading names one.
			function inCell(from, cell) {
				const lines = blanks.length && cell ? splitLine(cellLine(cell)) : [];
				const values = lines.map(line => { const gap = onlySlot(line); return gap && words.valuesFor(gap.slot, ctx.scope.concat(from)).find(value => value.startsWith(`${from}.`)); });
				return values.length > 1 && values.every(Boolean) ? values.map(token).join('\n') : null;
			}
			function over(entry) {
				const inner = Object.assign({}, ctx, { scope: ctx.scope.concat(entry.over) });
				const part = { kind: 'table', over: entry.over };
				if (ctx.topic && ctx.topic.method && entry.over === 'finding') part.where = { method: [ctx.topic.method] };
				part.columns = heads.map((head, index) => {
					const known = inCell(entry.over, body[0] && body[0][index]) || entry.texts[index];
					const pictured = words.isPicture(head) && imageRole(inner, head);
					const safe = blanks.length || known || words.isKnownHeading(head);
					if (pictured) return { heading: literal(head), parts: [mark({ kind: 'image', image: pictured }, true, null, kid.samples)] };
					if (known) return { heading: literal(head), parts: [mark({ kind: 'text', text: known }, true, null, kid.samples)] };
					const shared = !blanks.length && clearlyShared(unique(copies.filter(copy => copy.rows[0].some(cell => plain(cellLine(cell).text) === plain(head))).map(copy => copy.doc)));
					const result = open(Object.assign({}, ctx, { path: ctx.path.concat(head) }), kid.samples, {
						key: `column:${plain(head)}`, reason: 'unknown-column', text: head,
						choices: [leaveOut, complete].concat(TERMS.filter(value => VALUES[value].source === entry.over && !entry.texts.includes(token(value)) && (contract.severity || !VALUES[value].needsSeverity)).map(textChoice)), fallback: markerPart,
					});
					if (!result.parts.length) return null;
					return { heading: safe || shared ? literal(head) : MARKER, parts: result.parts };
				}).filter(Boolean);
				if (entry.over !== 'page' && blanks.length && body.length > 1 && empty < cells.length) note('table-rows-replaced', at);
				return part;
			}
		}

		// ---- sections and repeats ----

		const settleLeaf = (kid, ctx) => ({ text: settleText, list: settleList, image: settleImage, table: settleTable }[kid.t](kid, ctx));

		function settleKids(kids, ctx) {
			const out = [];
			let regions = [];
			const askedFor = [];
			let laidOut = false;
			let none = null;
			let hint = null;
			const used = new Set();
			const push = part => {
				// A block says all it has to say once, and so does a value or,
				// in reports read side by side, a label with its value.
				const name = part.kind === 'block' ? `block:${part.block}` : part.kind === 'text' && tokensIn(part.text).length === 1 && (onlyTokens(part.text) || (!hasTemplate && labelled({ segs: [{ text: part.text }] }))) ? part.text : null;
				if (name && used.has(name) && info.get(part) && !info.get(part).question) return;
				if (name) used.add(name);
				if (none && part.over === 'finding' && !part.empty) { part.empty = none; none = null; }
				out.push(part);
			};
			const flush = () => {
				if (!regions.length) return;
				// Neighbours open for one reason are one question.
				const samples = flat(regions.map(region => region.samples));
				const reason = reasonFor(regions);
				const ids = regions.map(region => region.choices.map(choice => choice.id));
				const shared = unique(flat(ids)).filter(id => ids.every(list_ => list_.includes(id)));
				const single = id => /^(?:block|value|repeat):|^complete$/.test(id);
				const choices = shared.map(id => ({ id, parts: () => (single(id) ? regions.slice(0, 1) : regions).reduce((parts, region) => parts.concat(region.choices.find(choice => choice.id === id).parts()), []) }));
				const keep = regions.every(region => region.keep) ? () => flat(regions.map(region => region.keep())) : markerPart;
				const result = open(regions[0].ctx, samples, { key: `part:${regions[0].ctx.path.map(plain).join('/')}${regions[0].ctx.hint ? `:${regions[0].ctx.hint}` : ''}`, reason, whole: true, text: regions.map(region => region.text).join('\n'), said: regions.some(region => region.said) ? together(regions.map(region => region.said || region.samples.map(saidIn))) : null, choices, fallback: keep });
				result.parts.forEach(push);
				regions = [];
			};
			// Text in copies where the template has a gap is what filled it.
			const gaps = hasTemplate && kids.some(kid => kid.samples && kid.samples.some(sample => sample.doc.template && (kid.t === 'text' ? slotsOf(sample.line).length && blank(sample.line) : kid.t === 'list' ? sample.items.some(line => slotsOf(line).length && blank(line)) : false)));
			const guided = hasTemplate && kids.some(kid => kid.t === 'text' && kid.samples.some(sample => sample.doc.template && words.isInstruction(sample.line.text)));
			// In a finding whose other parts are labelled, the one passage with
			// no label is what was found.
			const plainText = ctx.scope[ctx.scope.length - 1] === 'finding' && !hasTemplate ? kids.filter(kid => kid.t === 'text' && !kid.samples.some(sample => sample.bold || labelled(sample.line) || onlyTokens(tokenise(sample.line.text, sample, ctx)))) : [];
			const labels = plainText.length === 1 ? findingFields(kids) : new Set();
			const description = labels.size && !labels.has('finding.description') ? plainText[0] : null;
			let absorbs = guided || ctx.emptyInTemplate || (gaps && 'gap');
			const named = new Set(flat(kids.map(kid => (kid.samples || []).map(sample => sample.bind && sample.bind['finding.name']))).filter(Boolean).map(plain));
			if (named.size) ctx = Object.assign({}, ctx, { named });
			kids.forEach(kid => {
				if (kid.t === 'section' || kid.t === 'repeat') {
					flush();
					hint = null;
					(kid.t === 'section' ? settleSection(kid, ctx) : settleRepeat(kid, ctx)).forEach(push);
					return;
				}
				const here = Object.assign({}, ctx, { absorbs, described: kid === description }, hint && { hint, strongHint: true, topic: null });
				// A line that is only a label names the part under it.
				const line = kid.t === 'text' ? kid.samples[0].line : null;
				const label = line && !slotsOf(line).length && line.text.length < 60 && (kid.samples[0].bold || /:$/.test(line.text)) && kid.samples.every(sample => plain(sample.line.text) === plain(line.text)) ? line.text.replace(/:$/, '') : null;
				const named = label && ctx.scope.length ? words.valuesFor(label, ctx.scope).find(value => VALUES[value] && VALUES[value].source) : null;
				if (named) {
					flush();
					push(mark({ kind: 'text', text: literal(line.text) }, true, null, kid.samples));
					hint = named;
					return;
				}
				// What a list of the findings says about each is in the line before.
				const next = kids[kids.indexOf(kid) + 1];
				const before = kids[kids.indexOf(kid) - 1];
				const leadIn = over => over && over.t === 'text' && !slotsOf(over.samples[0].line).length && over.samples[0].line.text.length < 60 && over.samples.every(sample => plain(sample.line.text) === plain(over.samples[0].line.text))
					? words.valuesFor(over.samples[0].line.text.replace(/:$/, ''), ['finding']).find(value => STRONG.includes(value)) : null;
				// Labels that name no finding still go through the findings when
				// every list has one item for each row of the table beside it.
				const beside = kids.find(findingTable);
				const matchesTable = list_ => !!beside && list_.samples.length > 1 && list_.samples.length === beside.samples.length && list_.samples.every((sample, index) => sample.doc === beside.samples[index].doc && sample.items.length === beside.samples[index].rows.length - 1 && sample.items.every(line => { const pair = labelled(line); return pair && pair.rest.text.trim(); }));
				const listsFindings = (list_, led) => !!list_ && list_.t === 'list' && (list_.samples.every(sample => aboutFindings(sample, led)) || (led && matchesTable(list_)));
				if (leadIn(kid) && listsFindings(next, true) && nests('finding', ctx.scope)) {
					flush();
					push(mark({ kind: 'text', text: literal(line.text) }, true, null, kid.samples));
					return;
				}
				const opener = kid.t === 'list' && before && before.t === 'text' && before.samples.every(sample => /:$/.test(sample.line.text) && wordsOf(sample.line.text).length < 7) ? words.sourceIn(before.samples[0].line.text) : null;
				if (opener) here.lists = opener;
				if (listsFindings(kid, !!leadIn(before))) Object.assign(here, { leadIn: leadIn(before), perRow: !!leadIn(before) && matchesTable(kid) });
				// "No issues found" stands where there is nothing to list.
				const empties = line && ctx.scope.length && words.isNone(line.text) && !slotsOf(line).length ? unique(kid.samples.map(sample => tokenise(sample.line.text, sample, ctx))) : [];
				const isEmpty = empties.length === 1 && !namesSomeone(empties[0]);
				if (isEmpty && kids.slice(kids.indexOf(kid) + 1).some(other => (other.t === 'repeat' && other.over === 'finding') || findingTable(other))) {
					flush();
					none = empties[0];
					return;
				}
				const listing = isEmpty && out.concat().reverse().find(part => part.over === 'finding' && (part.kind === 'table' || part.kind === 'repeat') && !part.empty);
				if (listing) {
					flush();
					listing.empty = empties[0];
					return;
				}
				// An instruction about a part that is already here has done its work.
				const told = line && onlySlot(line);
				const spare = told && kid.samples.some(sample => sample.doc.template) && words.whenNone(told.slot);
				const listed = spare && out.concat().reverse().find(part => part.over === 'finding' && !part.empty);
				if (listed) { flush(); listed.empty = literal(spare); return; }
				if (told && words.isInstruction(told.slot) && out.some(part => part.over && words.sourceIn(told.slot) === part.over) && kid.samples.some(sample => sample.doc.template)) {
					note('instruction-left-out', ctx.path.join(' > '));
					return;
				}
				const asked = questions.size;
				const result = settleLeaf(kid, here);
				if (result.filled) { absorbs = true; result.parts.filter(part => part.kind === 'block').forEach(part => askedFor.push(part)); }
				if (kid.t === 'table' && questions.size > asked && ctx.topic && Array.from(questions.values()).slice(asked).some(question => question.items.some(item => item.reason === 'table' && item.choices.includes(`block:${ctx.topic.block}`)))) laidOut = true;
				if (result.region) {
					const last = regions[regions.length - 1];
					if (last && (last.ctx.hint !== here.hint || !!last.keep !== !!result.region.keep)) flush();
					regions.push(Object.assign(result.region, { ctx: here }));
					if (result.region.filled) absorbs = true;
				} else {
					if (result.parts.length) flush();
					result.parts.forEach(push);
				}
			});
			flush();
			// A block an instruction asked for, beside a part of the template
			// that already lays the same thing out, would print it twice.
			const goesThrough = (part, source) => part.over === source || (part.parts || []).some(inner => goesThrough(inner, source));
			return out.filter(part => {
				if (!askedFor.includes(part) || !(laidOut || (ctx.topic && ctx.topic.over && out.some(other => other !== part && goesThrough(other, ctx.topic.over))))) return true;
				note('instruction-left-out', ctx.path.join(' > '));
				return false;
			});
		}

		const NEUTRAL_TOPIC = { findings: 'finding', pages: 'page', criteria: 'criterion', principles: 'principle' };

		function headingText(section, ctx) {
			const { fromTemplate: blanks, fromReports: copies } = split(section.heads);
			const patterned = (blanks.length ? blanks : copies).filter(head => head.pattern);
			if (patterned.length) {
				const counts = new Map();
				patterned.forEach(head => counts.set(head.pattern, (counts.get(head.pattern) || 0) + 1));
				const pattern = Array.from(counts).sort((a, b) => b[1] - a[1])[0][0];
				// A template's "[Browser]" that every copy filled with a name
				// and a version asks for both.
				const filled = blanks.length ? unique(copies.map(head => head.pattern)) : [];
				return { text: filled.length === 1 && filled[0] && filled[0].startsWith(`${pattern} {`) ? filled[0] : pattern, settled: true };
			}
			if (blanks.length) {
				const filled = fillLine(blanks[0].line, ctx, section.heads);
				const text = filled.text.replace(/\n/g, ' ');
				if (text && !tokensIn(text).some(isOptional)) return { text, settled: filled.settled, question: filled.question };
				// A heading can't rest on a value an audit may not have.
				const asWritten = literal(blanks[0].line.text.replace(/\n/g, ' '));
				const asked = open(Object.assign({}, ctx, { path: ctx.path.concat(blanks[0].line.text) }), section.heads, {
					key: `heading:${ctx.path.concat(blanks[0].line.text).map(plain).join('/')}`, reason: 'heading', text: blanks[0].line.text,
					choices: [complete, { id: 'fixed', parts: () => [{ kind: 'text', text: asWritten }] }, leaveOut], fallback: markerPart,
				});
				return { text: asked.parts.length ? asked.parts[0].text.replace(/\n/g, ' ') : null, settled: asked.settled, question: asked.question };
			}
			const line = copies[0].line;
			const known = copies.find(head => words.isKnownHeading(head.line.text));
			if (known) return { text: literal(known.line.text.replace(/\n/g, ' ')), settled: true };
			const texts = copies.map(head => tokenise(head.line.text.replace(/\n/g, ' '), head, ctx));
			const named = texts.some(text => /\{client\}/.test(text)) || namesSomeone(texts[0]);
			const shared = unique(texts).length === 1 && clearlyShared(unique(copies.map(head => head.doc))) && !named;
			const make = () => [{ kind: 'text', text: texts[0] }];
			const result = open(Object.assign({}, ctx, { path: ctx.path.concat(line.text) }), section.heads, {
				key: shared ? 'shared-text' : named ? `heading:${ctx.path.concat(line.text).map(plain).join('/')}` : 'headings', reason: shared ? 'shared' : 'heading', text: line.text, said: copies.map(saidIn), keepsFirst: true,
				choices: (named ? [] : [{ id: 'fixed', parts: make }]).concat([complete, leaveOut]), fallback: markerPart,
			});
			return { text: result.parts.length ? result.parts[0].text.replace(/\n/g, ' ') : null, settled: result.settled, question: result.question };
		}

		function settleSection(section, ctx) {
			const { fromTemplate: blanks, fromReports: copies } = split(section.heads);
			const shown = (blanks[0] || copies[0]).line.text;
			const path = ctx.path.concat(shown);
			const patterned = !!(blanks[0] || copies[0]).pattern;
			const topic = patterned ? null : words.topicOf(shown) || copies.map(head => words.topicOf(head.line.text)).find(Boolean) || null;
			const label = !patterned && ctx.scope.length ? words.valuesFor(shown, ctx.scope).find(value => VALUES[value] && VALUES[value].source) : null;
			const inner = Object.assign({}, ctx, {
				path, level: ctx.level + 1,
				topic: label ? null : topic ? topic : patterned ? null : null,
				hint: label || (topic && topic.value) || null, strongHint: !!label,
				inCustomisation: ctx.inCustomisation || !!(topic && topic.id === 'browser-customisation'),
				emptyInTemplate: !!blanks.length && !section.kids.some(function inTemplate(kid) { return (kid.samples || kid.heads || []).some(sample => sample.doc.template) || (kid.kids || []).some(inTemplate); }),
			});
			const onlyCopies = hasTemplate && !blanks.length;
			if (onlyCopies) {
				const shared = clearlyShared(unique(copies.map(head => head.doc))) && !namesSomeone(shown);
				const result = open(Object.assign({}, ctx, { path }), section.heads, {
					key: `extra:${path.map(plain).join('/')}`, reason: 'only-in-copies', whole: true, text: shown, said: copies.map(saidInSection),
					choices: [leaveOut].concat(shared || words.isKnownHeading(shown) ? [{ id: 'complete', parts: () => [{ kind: 'section', heading: literal(shown), parts: topicPart(inner) ? [topicPart(inner)] : markerPart() }] }] : []),
					fallback: () => [],
				});
				// What an answer put here stands under the heading the copies have.
				if (!result.parts.length || result.parts[0].kind === 'section') return result.parts;
				const { question, item } = info.get(result.parts[0]);
				return [mark({ kind: 'section', heading: shared || words.isKnownHeading(shown) ? literal(shown) : MARKER, parts: result.parts }, true, question, section.heads, item)];
			}
			const heading = headingText(section, ctx);
			const headingAsks = taken();
			if (heading.text === null) return [];
			let parts;
			if (!section.kids.length || (inner.emptyInTemplate && topicPart(inner))) {
				const whole = topicPart(inner);
				const samples = section.heads;
				if (whole) parts = done(samples, whole).parts;
				else parts = open(inner, samples, { key: `part:${path.map(plain).join('/')}`, reason: 'empty', whole: true, text: shown, choices: topicChoices(inner).concat([complete, leaveOut]), fallback: markerPart }).parts;
			} else parts = settleKids(section.kids, inner);
			// A part left with nothing is left out, heading and all.
			if (!parts.length) return [];
			const part = { kind: 'section', heading: heading.text, parts };
			if (section.newPage && ctx.level < 3) part.startsOnNewPage = true;
			mark(part, heading.settled, heading.question, section.heads);
			info.get(part).asks = headingAsks;
			return [part];
		}

		function settleRepeat(repeat, ctx) {
			const samples = repeat.docs.map(doc => ({ doc }));
			const inner = Object.assign({}, ctx, { scope: ctx.scope.concat(repeat.over), topic: repeat.kids[0] && repeat.kids[0].t === 'section' ? null : ctx.topic, hint: null });
			if (hasTemplate && !repeat.docs.some(doc => doc.template)) {
				const heads = flat(repeat.kids.map(kid => kid.heads || []));
				// Findings the copies wrote where the template only left room.
				if (ctx.absorbs || ctx.emptyInTemplate) return [];
				if (NEUTRAL_TOPIC[(ctx.topic || {}).id] === repeat.over) return body();
				return open(ctx, samples, { key: `extra:${ctx.path.map(plain).join('/')}:${repeat.over}`, reason: 'only-in-copies', whole: true, text: SOURCES[repeat.over].label, said: heads.map(saidInSection), choices: [leaveOut, { id: `repeat:${repeat.over}`, parts: body }], fallback: () => [] }).parts;
			}
			if (repeat.foreign) {
				const key = 'severity-names';
				open(ctx, samples, { key, reason: 'severity-names', text: unique(repeat.foreign).join(', '), choices: [{ id: 'own-names', parts: () => [] }, { id: 'fettle-names', parts: () => [] }], fallback: () => [] });
			}
			if (!repeat.sure && !repeat.foreign) {
				return open(ctx, samples, { key: `repeat:${ctx.path.map(plain).join('/')}:${repeat.over}`, reason: 'repeats', whole: true, text: SOURCES[repeat.over].label, choices: [{ id: `repeat:${repeat.over}`, parts: body }, complete, leaveOut], fallback: ctx.level < 3 && !ctx.path.length ? body : markerPart }).parts;
			}
			return body();

			function body() {
				const parts = settleKids(repeat.kids, inner);
				if (!parts.length) return [];
				const part = { kind: 'repeat', over: repeat.over };
				if (ctx.topic && ctx.topic.method && repeat.over === 'finding') part.where = { method: [ctx.topic.method] };
				part.parts = parts;
				return [mark(part, true, null, samples)];
			}
		}

		/* The last look at words that came from reports alone: whatever rule
		   let them through, a line naming anybody's client is a question. An
		   answer somebody wrote out is theirs to keep. */
		function guard(parts, path) {
			return parts.map(part => {
				const about = info.get(part) || { from: [], asks: [] };
				if (about.written || templates.some(doc => about.from.includes(doc.id))) return Object.assign(part, part.parts && { parts: guard(part.parts, path) });
				const samples = reports.filter(doc => about.from.includes(doc.id)).map(doc => ({ doc }));
				const here = part.kind === 'section' ? path.concat(part.heading) : path;
				const checked = text => String(text).split('\n').map(line => {
					if (!namesSomeone(line)) return line;
					const result = open(Object.assign({}, base, { path: here }), samples, { key: `named:${here.map(plain).join('/')}`, reason: 'names-client', text: line, choices: [complete, leaveOut], fallback: markerPart });
					if (!result.settled) Object.assign(about, { settled: false, question: result.question });
					else if (result.parts.length) about.asks.push({ question: info.get(result.parts[0]).question, item: info.get(result.parts[0]).item });
					return result.parts.length ? result.parts[0].text : null;
				}).filter(line => line !== null).join('\n');
				if (part.heading !== undefined) part.heading = checked(part.heading).replace(/\n/g, ' ') || MARKER;
				if (part.kind === 'text') part.text = checked(part.text);
				if (part.items) part.items = part.items.map(checked).filter(Boolean);
				if (part.caption && namesSomeone(part.caption)) { delete part.caption; note('caption-left-out', here.join(' > ')); }
				if (part.empty) part.empty = checked(part.empty) || MARKER;
				(part.columns || []).forEach(column => { column.heading = checked(column.heading) || MARKER; if (column.parts) column.parts = guard(column.parts, here); });
				if (part.rows) part.rows = part.rows.map(row => row.map(cell => guard(cell, here)));
				if (part.parts) part.parts = guard(part.parts, here);
				return (part.kind === 'text' && !part.text) || (part.items && !part.items.length) || (part.parts && !part.parts.length) ? null : part;
			}).filter(Boolean);
		}

		const base = { scope: [], path: [], level: 1, topic: null, hint: null, inCustomisation: false };
		base.allowed = () => true;
		return { settle: kids => guard(settleKids(kids, base), []), questions, info, notes };
	}

	// ---- the draft ----

	const DEFAULT_LANGUAGE = 'en-GB';

	function build(readings, answers, options) {
		const contract = (options && options.contract) || {};
		const docs = readings.map(readDocument);
		const ordered = docs.filter(doc => doc.template).concat(docs.filter(doc => !doc.template));
		const trees = ordered.map(doc => { const tree = fold(doc.kids, doc, [], null); nameFindings(tree, doc); return tree; });
		const merged = trees.slice(1).reduce((whole, next) => mergeKids(whole, next), trees[0] || []);
		const work = settler(ordered, answers || {}, contract);
		let parts = work.settle(merged);
		// Everything at the top of a report sits under a heading. What an
		// answer put there has none to sit under, so it is given one to fill in.
		const headed = part => part.kind === 'section' || (part.kind === 'repeat' && part.parts.every(inner => inner.kind === 'section'));
		const under = inner => {
			const part = { kind: 'section', heading: MARKER, parts: [inner] };
			work.info.set(part, Object.assign({}, work.info.get(inner), { written: false, asks: [] }));
			return part;
		};
		const answeredIn = part => { const about = work.info.get(part); return !!about && about.settled && !!about.question; };
		parts = parts.filter(part => headed(part) || answeredIn(part)).map(part => (headed(part) ? part : under(part)));
		// Answers that leave everything out still leave a report to show, and
		// the questions to change them at.
		if (!parts.length && work.questions.size) parts = [{ kind: 'section', heading: MARKER, parts: [{ kind: 'text', text: MARKER }] }];
		const languages = unique(readings.map(reading => reading.outline.language).filter(tag => tag && tag !== 'en-US'));
		const structure = {
			language: languages.length === 1 ? languages[0] : DEFAULT_LANGUAGE,
			numbering: ordered[0] && ordered[0].numbered ? 'decimal' : 'none',
			parts,
		};
		const listed = [];
		(function walk(list_, path) {
			list_.forEach((part, index) => {
				const at = `${path}[${index}]`;
				const about = work.info.get(part);
				listed.push(Object.assign({ path: at, settled: true, question: null, item: null, asks: [], from: [] }, about));
				if (Array.isArray(part.parts)) walk(part.parts, `${at}.parts`);
				(part.columns || []).forEach((column, at_) => { if (column.parts) walk(column.parts, `${at}.columns[${at_}].parts`); });
				(part.rows || []).forEach((row, y) => row.forEach((cell, x) => walk(cell, `${at}.rows[${y}][${x}]`)));
			});
		}(parts, 'parts'));
		const questions = Array.from(work.questions.values()).map(question => {
			const every = id => question.items.every(item => item.choices.includes(id) || item.also.includes(id));
			const choices = question.choices.filter(every);
			return Object.assign({}, question, {
				reason: reasonFor(question.items), choices,
				also: question.items[0].also.filter(id => every(id) && !choices.includes(id)),
				answered: question.items.every(item => item.settled),
			});
		}).sort((a, b) => b.weight - a.weight);
		const notes = work.notes.concat(flat(ordered.map(doc => doc.notes.map(id => ({ id, at: doc.name })))));
		return { structure, parts: listed, questions, notes };
	}

	// ---- what a document is ----

	/* One bracketed word that names nothing a report holds, such as "[WCAG]"
	   or "[sic]", is as likely a report's own as a gap. */
	const quoted = seg => /^\[[^\s\]]+\]$/.test(seg.shown) && !words.isClient(seg.slot) && !words.isDate(seg.slot) && !words.isInstruction(seg.slot) && !words.isPicture(seg.slot) && !knownLabel(seg.slot) && !words.sourceIn(seg.slot);
	// Every line of a document, with how many gaps and criterion rows it has.
	function survey(outline) {
		const texts = [];
		let criteria = 0;
		let gaps = 0;
		(function read(nodes) {
			nodes.forEach(node => {
				if (node.kind === 'table') {
					node.rows.forEach(row => {
						row.forEach(read);
						const first = row[0] && row[0][0];
						const second = row[1] && row[1][0];
						if ([first, second].some(cell => cell && cell.pieces && /^[1-4]\.[1-5]\.\d{1,2}\b/.test(textOf(cell.pieces)))) criteria += 1;
					});
				}
				(node.items || (node.pieces ? [node] : [])).forEach(entry => {
					texts.push(textOf(entry.pieces));
					gaps += entry.pieces.filter(piece => piece.empty).length + words.segments(entry.pieces.filter(piece => piece.field === undefined).map(piece => piece.text).join('')).filter(seg => seg.slot !== undefined && !quoted(seg)).length;
				});
			});
		}(outline.nodes));
		return { texts, criteria, gaps };
	}
	const FEWEST_GAPS = 3;
	function recognise(name, outline) {
		const { texts, criteria, gaps } = survey(outline);
		const headings = outline.nodes.filter(node => node.kind === 'heading').map(node => plain(textOf(node.pieces)));
		const title = plain(`${name.replace(/\.[a-z]+$/i, '')} ${texts.slice(0, 3).join(' ')}`);
		const has = (...names) => names.some(entry => headings.some(heading => heading.includes(entry)));
		if (/accessibility statement/.test(title) || (has('compliance status', 'conformance status') && has('feedback', 'enforcement'))) return 'statement';
		if (/\bstyle guide\b|\bhouse style\b|\bwriting guide\b/.test(title)) return 'style-guide';
		if (/\bcheck ?list\b/.test(title) || (criteria > 20 && headings.length < 4)) return 'checklist';
		if (/\btemplate\b/.test(plain(name.replace(/\.[a-z]+$/i, '')))) return 'template';
		return gaps >= FEWEST_GAPS ? 'template' : 'report';
	}
	// What a document says itself, rather than a gap or a label.
	const real = text => !!plain(text) && !words.segments(text).some(seg => seg.slot !== undefined) && !knownLabel(text);
	const RESULT = /^(?:pass(?:ed|es)?|fail(?:ed|s)?|(?:partially |partly )?supports?|does not support)$/i;
	/* Whether a template is still blank. Neither its file name nor a few gaps
	   prove it, as a report part-way through being written has both. So one
	   gap in ten lines is the least, and a page, a finding, a criterion's
	   result or a date of testing already filled in makes it a report. A real
	   template that fails this is only treated with more care. */
	function isBlank(outline) {
		const { texts, gaps } = survey(outline);
		if (gaps < FEWEST_GAPS || gaps * 10 < texts.length) return false;
		const doc = readDocument({ id: '', name: '', kind: 'report', outline });
		if (doc.details.some(entry => ['audit.testingDate', 'audit.issued'].includes(entry.value) && real(entry.text))) return false;
		if ([...doc.pages, ...doc.findings].some(real)) return false;
		let filled = false;
		const named = text => real(text) && !words.topicOf(text) && !words.itemOf(text);
		(function read(kids, found) {
			kids.filter(kid => kid.t === 'section').forEach(section => {
				const title = section.heads[0].line.text;
				if (found && named(title)) filled = true;
				read(section.kids, found || (words.topicOf(title) || {}).id === 'findings');
			});
		}(doc.kids, false));
		eachLeaf(doc.kids, kid => {
			if (kid.t !== 'table') return;
			kid.samples[0].rows.forEach(row => {
				const cells = row.map(cell => cellLine(cell).text.trim());
				if (cells.some(text => (words.itemOf(text) || {}).over === 'criterion') && cells.some(text => RESULT.test(text))) filled = true;
			});
		});
		return !filled;
	}

	// ---- what stays in a template ----

	/* The outline node where a template's report text starts, or null where
	   it has none: what stands above it is the cover, which a draft holds
	   nothing of. */
	const bodyStart = outline => readDocument({ id: '', name: '', kind: 'template', outline }).start;

	const FIELD = /^\{\{\s*(?:r\s+)?[A-Za-z_][A-Za-z0-9_]*\s*\}\}$/;
	const fieldName = text => (words.plain(text).normalize('NFD').replace(/[^a-z0-9]+/g, '_').slice(0, 60).replace(/^_+|_+$/g, '').replace(/^(?=\d)/, 'field_'));
	/* The gaps in a line of the cover, a header or a footer, as
	   { start, end, name, words }: the field it becomes and what the document
	   calls it. One with no name of its own, or a bare date or number, takes the label
	   in front of it, or `label`; one with neither is left alone. */
	function gapsIn(text, label) {
		let at = 0;
		const out = [];
		words.segments(text).forEach(seg => {
			const start = at;
			at += (seg.slot !== undefined ? seg.shown : seg.text).length;
			if (seg.slot === undefined || FIELD.test(seg.shown) || quoted(seg)) return;
			const before = /([^:\n\t]{2,60}?)\s*:\s*$/.exec(text.slice(0, start));
			const called = before ? before[1] : start ? '' : String(label || '').replace(/\s*:\s*$/, '');
			const own = ((words.isDate(seg.slot) || /^v?\d+(?:\.\d+)*$/i.test(seg.slot)) && called) || seg.slot || called;
			const name = fieldName(own);
			if (name) out.push({ start, end: at, name, words: own });
		});
		return out;
	}

	// ---- who the documents name ----

	// How Redaction files each detail a document gives about itself.
	const NAMED_AS = Object.freeze({ client: 'organisation', 'project.title': 'service', 'project.address': 'url', 'tester.names': 'person', 'tester.departments': 'detail', 'contact.line': 'detail' });
	// Words a report capitalises that name no client, place or person.
	const ORDINARY = new Set((`a aa aaa i no none yes not met fail pass failed passed partially fully supports level version versions part parts section sections appendix table figure page
		january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday
		wcag w3c wai en psbar vpat acr ada pour web content accessibility guidelines success criterion criteria conformance perceivable operable understandable robust
		public sector bodies websites mobile applications regulations equality act european british united kingdom uk eu
		critical serious moderate minor high medium low severity priority
		html css aria pdf url ui ux api svg js javascript word excel english
		chrome firefox safari edge opera internet explorer nvda jaws voiceover talkback narrator zoomtext dragon naturallyspeaking windows macos mac ios ipados android iphone ipad
		axe lighthouse wave arc fettle auditpad scanner microsoft google apple
		introduction purpose background executive summary overview objectives objective aims aim about recommendations recommendation glossary terms term meaning definition definitions
		approach method methods methodology process testing tests test tested tools tool assistive technology technologies device devices desktop phone browser browsers default view views screen reader magnifier keyboard
		headline quick wins key results result findings finding issues issue detailed detail details statistics score rating overall numbers principle principles standard standards exclusions out standing
		client customer prepared author authors reviewer reviewers auditor auditors reviewed commissioned date dates status name names role reference references document control distribution history revision change next steps follow up retest
		get touch contact contacts acknowledgements disclaimer licence copyright confidential contents insert delete choose click tap
		${words.topics().join(' ')}`).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
	// Ordinary words that open a sentence, or a report's line of text.
	const COMMON_OPENERS = 'the this these that those there it its we you your our they he she if when where while what why how who each every all any some one two three first next last before after during for from in on at to of by with as and but or is are was were do does did has have please see use used using changes about overall only other most many both another'.split(' ');
	// Ordinary words that open a sentence someone speaks.
	const SPOKEN_OPENERS = 'so okay ok right now then here again well just also because still yes yeah no let looks looking going starting moving back good great sorry actually nothing something everything everyone thanks thank hello hi same not maybe perhaps really only'.split(' ');
	const CONTACT = /\+?\d[\d\s().-]{6,}\d|\S@\S|\b[\p{L}\p{N}-]+\.\p{L}{2,}\b/u;
	const spelled = word => word.toLowerCase().replace(/['\u2019].*$/, '');
	/* Whether a text could name someone no label gave away: it has a
	   capitalised word no report uses for anything else, a script without
	   capitals, or something shaped like a phone number or an address. One
	   that opens a sentence is ordinary where the documents also write it
	   small, as is any word of a heading. */
	function couldName(text, small, heading) {
		if (CONTACT.test(text) || /\p{Lo}/u.test(text)) return true;
		return [...text.matchAll(/\p{Lu}[\p{L}\p{N}'\u2019]*/gu)].some(found => {
			const word = spelled(found[0]);
			if (ORDINARY.has(word)) return false;
			const opens = heading || /(?:^|[.!?:;(|"\u201c])\s*$/.test(text.slice(0, found.index));
			return !(opens && small.has(word));
		});
	}

	/* The names in the documents that must not leave the device with their
	   text, as { terms, clientNamed, mentions, couldName }. Every document is
	   read as a report, whatever kind it was given: a template started from a
	   finished report can still name its client. `terms` is what Redaction takes;
	   `clientNamed` is whether one gives a real client, service or address;
	   `mentions` is looser, and says whether a text could name one.
	   `couldName(text, heading)` is for names nothing in the documents
	   labels: whether a text holds a word that could be one. `spoken` is what
	   someone says in a recording, as a list of sentences: the words it
	   writes small are ordinary too. */
	function namesIn(readings, spoken) {
		const docs = readings.map(reading => readDocument(Object.assign({}, reading, { kind: 'report' })));
		docs.forEach(doc => {
			doc.details = doc.details.filter(entry => real(entry.text));
			doc.others = doc.others.filter(real);
			doc.called = (doc.called || []).filter(real);
		});
		const terms = [];
		const add = (term, category) => { if (!terms.some(entry => entry.term === term)) terms.push({ term, category }); };
		docs.forEach(doc => {
			doc.details.forEach(entry => {
				if (!own(NAMED_AS, entry.value)) return;
				add(entry.text, NAMED_AS[entry.value]);
				if (entry.value === 'tester.names') entry.text.split(/\s*(?:,|;|&|\band\b)\s*/).filter(name => name.length > 2).forEach(name => add(name, 'person'));
			});
			doc.others.concat(doc.called).forEach(text => add(text, 'organisation'));
			// One plain word, such as "search", is as likely a heading's as a page's.
			doc.pages.forEach(name => { if (wordsOf(name).length > 1 && !knownLabel(name)) add(name, 'page'); });
		});
		const names = docs.map(namesOf);
		const heard = spoken || [];
		const small = new Set(flat(readings.map(reading => survey(reading.outline).texts)).concat(heard).join(' ').match(/(?<![\p{L}\p{N}])\p{Ll}[\p{Ll}\p{N}]*/gu) || []);
		COMMON_OPENERS.concat(heard.length ? SPOKEN_OPENERS : []).forEach(word => small.add(word));
		return {
			terms,
			clientNamed: docs.some(doc => doc.details.some(entry => NAMING.includes(entry.value))),
			mentions: text => names.some(entry => mentions(entry, text)),
			couldName: (text, heading) => couldName(String(text || ''), small, !!heading),
		};
	}

	return { build, recognise, isBlank, bodyStart, gapsIn, namesIn, MARKER };
}));
