/* Auditpad Scanner — language reading (WCAG 3.1.1 and 3.1.2).
   Three pure parts and a page half:

   - checkLanguageTag reads a lang value as a BCP 47 tag: present,
     well-formed, and naming a language rather than "undetermined" or "no
     linguistic content". It checks the syntax only; whether a well-formed
     subtag is in the IANA registry is left to the auditor.
   - guessLanguage reads which language a passage is written in, from how
     often the commonest short words of twelve languages appear in it and,
     for other alphabets, from the script. It is deliberately cautious: it
     names a language as confident only with enough words and a clear lead
     over the next language, and says it is unsure otherwise.
   - compareLanguage puts a declared tag beside a guess: they agree, they
     differ, or the guess is too unsure to say.

   The page half, collectLanguage(doc), reads the page's declared language
   and a sample of its main text, the other languages its parts declare, and
   the longer passages whose words read as another language than the one
   declared around them.

   Everything here is evidence for the auditor: it never answers a check and
   is never saved. Loadable in the browser (global `ScannerTextLanguage`) and
   in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./dom-identity.js'));
	} else {
		root.ScannerTextLanguage = factory(root.ScannerDomIdentity);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerDomIdentity) {
	'use strict';

	// ---- BCP 47 well-formedness ----

	/* RFC 5646's tag grammar, case-insensitive: a language subtag (two or
	   three letters with up to three extended subtags, or four to eight
	   letters), then optional script, region, variants, extensions and a
	   private-use part. */
	const LANGTAG = /^([a-z]{2,3}(?:-[a-z]{3}){0,3}|[a-z]{4,8})(-[a-z]{4})?(-(?:[a-z]{2}|[0-9]{3}))?((?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*)((?:-[0-9a-wy-z](?:-[a-z0-9]{2,8})+)*)(-x(?:-[a-z0-9]{1,8})+)?$/i;
	const PRIVATE_USE = /^x(?:-[a-z0-9]{1,8})+$/i;
	// The whole tags RFC 5646 keeps from earlier rules.
	const GRANDFATHERED = new Set([
		'en-gb-oed', 'i-ami', 'i-bnn', 'i-default', 'i-enochian', 'i-hak', 'i-klingon', 'i-lux', 'i-mingo',
		'i-navajo', 'i-pwn', 'i-tao', 'i-tay', 'i-tsu', 'sgn-be-fr', 'sgn-be-nl', 'sgn-ch-de',
		'art-lojban', 'cel-gaulish', 'no-bok', 'no-nyn', 'zh-guoyu', 'zh-hakka', 'zh-min', 'zh-min-nan', 'zh-xiang',
	]);
	// Codes that are well-formed but name no language a voice can speak in.
	const NOT_A_LANGUAGE = new Set(['und', 'zxx', 'mis', 'mul']);

	/* checkLanguageTag(value) -> { state, reason, tag, primary }
	   state 'missing' (no value), 'invalid' or 'valid'. An invalid tag gives
	   its reason: 'separator' (an underscore or a space, as in en_GB),
	   'syntax' (not a BCP 47 tag, as in "english" or "e"), 'private' (a
	   private-use tag), 'notLanguage' (und, zxx, mis, mul) or 'repeated' (a
	   variant or extension given twice). `primary` is the lower-case
	   language subtag of a valid tag. Four- to eight-letter language subtags
	   are well-formed but none is registered, so they read as 'syntax'. */
	function checkLanguageTag(value) {
		const tag = String(value == null ? '' : value).trim();
		if (!tag) return { state: 'missing', reason: 'missing', tag: '', primary: '' };
		const invalid = reason => ({ state: 'invalid', reason, tag, primary: '' });
		if (/[_\s]/.test(tag)) return invalid('separator');
		const lower = tag.toLowerCase();
		// The i- tags name no language subtag to compare.
		if (GRANDFATHERED.has(lower)) return { state: 'valid', reason: '', tag, primary: lower.startsWith('i-') ? '' : lower.split('-')[0] };
		if (PRIVATE_USE.test(tag)) return invalid('private');
		const match = LANGTAG.exec(tag);
		const primary = match ? match[1].split('-')[0].toLowerCase() : '';
		if (!primary || primary.length >= 4) return invalid('syntax');
		if (NOT_A_LANGUAGE.has(primary)) return invalid('notLanguage');
		const variants = (match[4] || '').toLowerCase().split('-').filter(Boolean);
		const singletons = (match[5] || '').toLowerCase().split('-').filter(part => part.length === 1);
		if (new Set(variants).size !== variants.length || new Set(singletons).size !== singletons.length) return invalid('repeated');
		return { state: 'valid', reason: '', tag, primary };
	}

	// ---- The language guess ----

	/* The commonest short words of each language: articles, conjunctions,
	   prepositions, pronouns and auxiliaries. A word may sit in more than one
	   list; words every language shares ("a", "i", "o") are left out of the
	   lists where they would only add noise. */
	const STOP_WORDS = Object.freeze({
		en: ['the', 'and', 'of', 'to', 'is', 'are', 'were', 'for', 'on', 'with', 'that', 'this', 'you', 'your', 'we',
			'our', 'from', 'have', 'has', 'not', 'can', 'at', 'by', 'be', 'it', 'or', 'if', 'they', 'their', 'which',
			'when', 'how', 'all', 'more', 'about', 'what', 'there', 'been', 'would', 'should', 'these', 'those', 'any',
			'may', 'into', 'than', 'who', 'its', 'out', 'only', 'other', 'after', 'before', 'each', 'us', 'will'],
		fr: ['le', 'la', 'les', 'des', 'du', 'une', 'et', 'est', 'sont', 'nous', 'vous', 'pour', 'dans', 'avec', 'sur',
			'qui', 'que', 'pas', 'ne', 'au', 'aux', 'ce', 'cette', 'ces', 'votre', 'vos', 'notre', 'nos', 'mais', 'ou',
			'il', 'elle', 'ils', 'être', 'été', 'très', 'plus', 'par', 'leur', 'comme', 'peut', 'tout', 'aussi', 'sans'],
		de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'mit', 'sich', 'auf', 'für', 'von', 'dem', 'ein', 'eine',
			'einen', 'einem', 'zu', 'im', 'werden', 'wird', 'sind', 'wir', 'sie', 'ich', 'auch', 'oder', 'aber', 'bei',
			'nach', 'wie', 'noch', 'nur', 'über', 'kann', 'können', 'haben', 'hat', 'ihre', 'ihr', 'diese', 'dieser',
			'wenn', 'sehr', 'unsere', 'durch'],
		es: ['el', 'los', 'las', 'del', 'una', 'que', 'y', 'en', 'es', 'por', 'para', 'con', 'se', 'su', 'sus', 'al',
			'lo', 'como', 'más', 'pero', 'este', 'esta', 'está', 'están', 'son', 'fue', 'muy', 'también', 'puede',
			'usted', 'nuestro', 'nuestra', 'sobre', 'entre', 'desde', 'cuando', 'hay', 'todos', 'ser'],
		it: ['il', 'lo', 'la', 'gli', 'le', 'che', 'di', 'del', 'della', 'dei', 'delle', 'è', 'per', 'con', 'non',
			'una', 'sono', 'nel', 'nella', 'si', 'al', 'alla', 'anche', 'come', 'più', 'ma', 'questo', 'questa',
			'essere', 'ha', 'ci', 'da', 'dal', 'suo', 'sua', 'loro', 'molto', 'può', 'tutti', 'ed'],
		pt: ['os', 'as', 'um', 'uma', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas', 'é', 'que',
			'para', 'com', 'por', 'não', 'mais', 'se', 'ao', 'à', 'como', 'mas', 'foi', 'são', 'também', 'você',
			'seu', 'sua', 'ser', 'muito', 'pelo', 'pela', 'este', 'esta', 'isso', 'nosso', 'nossa'],
		nl: ['de', 'het', 'een', 'en', 'van', 'is', 'op', 'te', 'dat', 'die', 'niet', 'met', 'voor', 'zijn', 'er',
			'aan', 'ook', 'als', 'bij', 'om', 'wordt', 'worden', 'kan', 'kunt', 'maar', 'naar', 'uit', 'wij', 'ons',
			'onze', 'uw', 'deze', 'dit', 'door', 'heeft', 'hebben', 'meer', 'nog', 'wat', 'zich'],
		sv: ['och', 'att', 'det', 'som', 'en', 'på', 'är', 'av', 'för', 'med', 'till', 'den', 'har', 'inte', 'om',
			'ett', 'jag', 'vi', 'kan', 'men', 'sig', 'så', 'eller', 'också', 'efter', 'vid', 'hade', 'när', 'vara',
			'alla', 'där', 'här', 'mycket', 'får', 'oss', 'vår', 'våra', 'blir', 'ska'],
		da: ['og', 'at', 'det', 'er', 'en', 'til', 'af', 'på', 'for', 'med', 'som', 'den', 'har', 'ikke', 'et', 'jeg',
			'vi', 'kan', 'men', 'sig', 'så', 'eller', 'også', 'efter', 'ved', 'havde', 'når', 'være', 'alle', 'der',
			'her', 'mig', 'dig', 'nu', 'nogle', 'hvad', 'mellem', 'gennem', 'mod', 'bliver', 'vores', 'skal'],
		no: ['og', 'å', 'det', 'er', 'en', 'til', 'av', 'på', 'for', 'med', 'som', 'den', 'har', 'ikke', 'et', 'jeg',
			'vi', 'kan', 'men', 'seg', 'så', 'eller', 'også', 'etter', 'ved', 'hadde', 'når', 'være', 'alle', 'der',
			'her', 'meg', 'deg', 'nå', 'noen', 'hva', 'mellom', 'gjennom', 'mot', 'blir', 'våre', 'vår', 'skal'],
		pl: ['się', 'nie', 'że', 'jest', 'na', 'do', 'jak', 'po', 'ale', 'od', 'za', 'dla', 'przez', 'są', 'być',
			'lub', 'oraz', 'jako', 'tylko', 'może', 'można', 'przy', 'już', 'jego', 'jej', 'ich', 'tego', 'także',
			'który', 'która', 'które', 'ten', 'ta', 'te', 'czy', 'bardzo', 'w', 'z'],
		cy: ['yr', 'ac', 'yn', 'mae', 'ei', 'eich', 'gyda', 'wedi', 'bod', 'fel', 'ond', 'neu', 'hefyd', 'hyn', 'sydd',
			'gan', 'pan', 'drwy', 'ein', 'chi', 'eu', 'fydd', 'gael', 'cael', 'oes', 'hwn', 'hon', 'rhaid', 'gall',
			'gallwch', 'fod', 'nid', 'oedd', 'ydy', 'ydych', 'rydym', 'rydych', 'y', 'ar', 'am', 'dim'],
	});
	const GUESSED_LANGUAGES = Object.freeze(Object.keys(STOP_WORDS));
	const WORD_SETS = {};
	GUESSED_LANGUAGES.forEach(code => { WORD_SETS[code] = new Set(STOP_WORDS[code]); });

	/* Letters that belong to few of the twelve languages. A word carrying
	   one counts once more for each language listed. */
	const LETTER_HINTS = [
		{ pattern: /[łąęśźżńć]/, languages: ['pl'] },
		{ pattern: /[ŵŷ]/, languages: ['cy'] },
		{ pattern: /ß/, languages: ['de'] },
		{ pattern: /ñ/, languages: ['es'] },
		{ pattern: /[ãõ]/, languages: ['pt'] },
		{ pattern: /œ/, languages: ['fr'] },
		{ pattern: /[øæ]/, languages: ['da', 'no'] },
	];

	/* Other alphabets settle the language, or the family, from the letters
	   alone. `languages` lists what a script can be written in, for the
	   comparison with a declared tag; a script one language owns names it. */
	const SCRIPTS = Object.freeze([
		{ script: 'cyrillic', pattern: /[Ѐ-ӿ]/, languages: ['ru', 'uk', 'be', 'bg', 'mk', 'sr', 'kk', 'ky', 'mn', 'tg'] },
		{ script: 'greek', pattern: /[Ͱ-Ͽ]/, languages: ['el'] },
		{ script: 'arabic', pattern: /[؀-ۿ]/, languages: ['ar', 'fa', 'ur', 'ps', 'ku', 'sd', 'ug'] },
		{ script: 'hebrew', pattern: /[֐-׿]/, languages: ['he', 'yi'] },
		{ script: 'kana', pattern: /[぀-ヿ]/, languages: ['ja'] },
		{ script: 'hangul', pattern: /[가-힯ᄀ-ᇿ]/, languages: ['ko'] },
		{ script: 'han', pattern: /[一-鿿]/, languages: ['zh', 'ja'] },
		{ script: 'devanagari', pattern: /[ऀ-ॿ]/, languages: ['hi', 'mr', 'ne', 'sa'] },
		{ script: 'thai', pattern: /[฀-๿]/, languages: ['th'] },
	]);
	const SCRIPT_OF_LANGUAGE = {};
	SCRIPTS.forEach(entry => entry.languages.forEach(code => {
		if (!SCRIPT_OF_LANGUAGE[code]) SCRIPT_OF_LANGUAGE[code] = entry.script;
	}));
	// Japanese mixes kana with Chinese characters; either reads as Japanese.
	SCRIPT_OF_LANGUAGE.ja = 'kana';

	// Primary subtags that name the same language for this comparison.
	const SAME_LANGUAGE = { nb: 'no', nn: 'no', iw: 'he', ji: 'yi', in: 'id' };

	function canonical(primary) {
		const code = String(primary || '').toLowerCase();
		return SAME_LANGUAGE[code] || code;
	}

	// Fewer words than this is never a confident reading.
	const MIN_WORDS = 8;
	// Fewer letters than this in another alphabet is never a confident reading.
	const MIN_SCRIPT_LETTERS = 12;

	function wordsOf(text) {
		const normal = String(text || '').normalize('NFC').toLowerCase();
		return normal.match(/[\p{L}\p{M}]+/gu) || [];
	}

	function scriptOf(text) {
		let latin = 0;
		const counts = new Map();
		for (const ch of String(text || '')) {
			if (/[a-zA-ZÀ-ɏ]/.test(ch)) { latin += 1; continue; }
			const entry = SCRIPTS.find(candidate => candidate.pattern.test(ch));
			if (entry) counts.set(entry, (counts.get(entry) || 0) + 1);
		}
		let best = null;
		counts.forEach((count, entry) => { if (!best || count > best.count) best = { entry, count }; });
		// Japanese text is mostly kana with Chinese characters among it.
		const kana = SCRIPTS.find(entry => entry.script === 'kana');
		if (best && best.entry.script === 'han' && (counts.get(kana) || 0) > 0) best = { entry: kana, count: best.count + counts.get(kana) };
		if (!best || best.count <= latin) return { script: 'latin', letters: latin };
		return { script: best.entry.script, letters: best.count, entry: best.entry };
	}

	/* guessLanguage(text) -> { language, script, confident, words, scores }
	   `language` is the likeliest of the twelve languages for Latin text, or
	   the one language a script belongs to; '' when nothing points
	   anywhere. `confident` is true only with at least MIN_WORDS words, three
	   or more hits for the leader, and a lead of two or more hits and a
	   third over the runner-up. `scores` lists the hit counts, best first. */
	function guessLanguage(text) {
		const script = scriptOf(text);
		if (script.script !== 'latin') {
			const languages = script.entry.languages;
			return {
				language: languages.length === 1 ? languages[0] : '',
				script: script.script,
				confident: script.letters >= MIN_SCRIPT_LETTERS,
				words: wordsOf(text).length,
				scores: [],
			};
		}
		const words = wordsOf(text);
		const hits = {};
		GUESSED_LANGUAGES.forEach(code => { hits[code] = 0; });
		words.forEach(word => {
			GUESSED_LANGUAGES.forEach(code => { if (WORD_SETS[code].has(word)) hits[code] += 1; });
			LETTER_HINTS.forEach(hint => {
				if (hint.pattern.test(word)) hint.languages.forEach(code => { hits[code] += 1; });
			});
		});
		const scores = GUESSED_LANGUAGES.map(code => ({ language: code, hits: hits[code] }))
			.sort((a, b) => b.hits - a.hits || GUESSED_LANGUAGES.indexOf(a.language) - GUESSED_LANGUAGES.indexOf(b.language));
		const best = scores[0];
		const second = scores[1];
		const confident = words.length >= MIN_WORDS && best.hits >= 3
			&& best.hits - second.hits >= 2 && best.hits >= second.hits * 1.34;
		return { language: best.hits ? best.language : '', script: 'latin', confident, words: words.length, scores };
	}

	/* compareLanguage(declaredTag, guess) -> 'agrees' | 'differs' | 'unsure'
	   'differs' only for a confident guess that cannot be the declared
	   language: another of the twelve languages, or another alphabet. A
	   declared language outside the twelve is compared by alphabet alone,
	   since its words are not in the lists. */
	function compareLanguage(declaredTag, guess) {
		const declared = canonical(checkLanguageTag(declaredTag).primary);
		if (!declared || !guess || !guess.confident) return 'unsure';
		const guessed = canonical(guess.language);
		if (guessed && guessed === declared) return 'agrees';
		const declaredScript = SCRIPT_OF_LANGUAGE[declared] || 'latin';
		if (guess.script !== 'latin') {
			if (guess.script === declaredScript || (guess.script === 'han' && declared === 'ja')) return guessed ? 'differs' : 'unsure';
			return 'differs';
		}
		if (declaredScript !== 'latin') return 'differs';
		return GUESSED_LANGUAGES.includes(declared) ? 'differs' : 'unsure';
	}

	/* languageName(tag, locale) -> the language's English name, such as
	   "French" for "fr-CA", or '' where the browser cannot name it. */
	function languageName(tag, locale) {
		const primary = checkLanguageTag(tag).primary;
		if (!primary || typeof Intl === 'undefined' || typeof Intl.DisplayNames !== 'function') return '';
		try {
			const name = new Intl.DisplayNames([locale || 'en-GB'], { type: 'language', fallback: 'none' }).of(primary);
			return name || '';
		} catch (err) {
			return '';
		}
	}

	// ---- The readings the checks propose from ----

	// Enough words that a declared language none of them belongs to is a
	// reading, not a short sample.
	const UNLIKELY_MIN_WORDS = 40;
	// The declared language's own common words, at most this many in a sample
	// that long, read as text that is not in it.
	const UNLIKELY_MAX_HITS = 1;

	/* pageLanguageReading(facts) -> { tag, xmlTag, xmlDiffers, compared, unlikely, proposed }
	   From what collectLanguage read: the html element's lang and xml:lang
	   checks, and how the main text's guess compares with lang. The answer
	   proposed is 'no' for a missing or invalid lang, a confident mismatch,
	   or, where lang names one of the twelve languages, a long sample that
	   holds almost none of that language's common words (`unlikely`).
	   A sample too short to read at all keeps 'yes'. A sample long enough to
	   read that stays unsure proposes nothing (null), because the text may
	   be in a language this reading does not know. */
	function pageLanguageReading(facts) {
		const f = facts || {};
		const tag = checkLanguageTag(f.lang);
		const xmlTag = f.xmlLang ? checkLanguageTag(f.xmlLang) : null;
		const xmlDiffers = !!(xmlTag && String(f.xmlLang).trim().toLowerCase() !== String(f.lang || '').trim().toLowerCase());
		const compared = tag.state === 'valid' ? compareLanguage(tag.tag, f.guess) : 'unsure';
		const guess = f.guess || {};
		const declared = canonical(tag.primary);
		const entry = Array.isArray(guess.scores) ? guess.scores.find(score => score.language === declared) : null;
		const unlikely = compared === 'unsure' && guess.script === 'latin' && GUESSED_LANGUAGES.includes(declared)
			&& (Number(guess.words) || 0) >= UNLIKELY_MIN_WORDS && !!entry && entry.hits <= UNLIKELY_MAX_HITS;
		let proposed = 'yes';
		if (tag.state !== 'valid' || compared === 'differs' || unlikely) proposed = 'no';
		else if (compared === 'unsure' && (Number(guess.words) || 0) >= MIN_WORDS) proposed = null;
		return { tag, xmlTag, xmlDiffers, compared, unlikely, proposed };
	}

	const PART_FLAGS = Object.freeze(['unmarked', 'invalid', 'mismatched']);

	/* languagePartsReading(facts) -> { groups, marked, flaggedCount, total, truncated, proposed }
	   Groups the parts collectLanguage found by flag, in PART_FLAGS order:
	   passages reading as another language with no lang of their own,
	   lang values that are not valid tags, and marked parts whose words
	   read as another language than the one marked. `marked` holds the
	   parts that declare another language and raise nothing. The answer
	   proposed is 'no' while anything is flagged; otherwise nothing, since
	   short phrases are too short to read. */
	function languagePartsReading(facts) {
		const f = facts || {};
		const parts = Array.isArray(f.parts) ? f.parts : [];
		const groups = PART_FLAGS.map(flag => ({ flag, rows: parts.filter(row => row.flag === flag) }))
			.filter(group => group.rows.length);
		const marked = parts.filter(row => !PART_FLAGS.includes(row.flag));
		const flaggedCount = parts.length - marked.length;
		const total = Math.max(Number(f.total) || 0, parts.length);
		return { groups, marked, flaggedCount, total, truncated: total > parts.length, proposed: flaggedCount ? 'no' : null };
	}

	// ---- The page half ----

	const PAGE_SAMPLE_WORDS = 400;
	const PART_MIN_WORDS = 12;
	const PART_CAP = 100;
	const BLOCK_WALK_CAP = 3000;
	const TEXT_MAX = 120;
	const BLOCK_SELECTOR = 'p, li, dd, dt, td, th, blockquote, figcaption, caption, h1, h2, h3, h4, h5, h6, label, legend, summary, div';
	const SKIPPED = 'script, style, noscript, template, code, pre, kbd, samp, var, textarea, svg, math';

	function cut(value, max) {
		const limit = max || TEXT_MAX;
		const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
		return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
	}

	function shown(el) {
		if (!el.getClientRects || !el.getClientRects().length) return false;
		return typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true });
	}

	// The text a block owns: its text nodes, outside any nested block,
	// skipped element or element that declares a language of its own.
	function ownText(block) {
		let text = '';
		const walk = node => {
			node.childNodes.forEach(child => {
				if (child.nodeType === 3) { text += child.nodeValue; return; }
				if (child.nodeType !== 1) return;
				if (child.matches(SKIPPED) || child.matches(BLOCK_SELECTOR) || child.hasAttribute('lang')) return;
				text += ' ';
				walk(child);
				text += ' ';
			});
		};
		walk(block);
		return text.replace(/\s+/g, ' ').trim();
	}

	/* collectLanguage(doc) -> {
	     ok, lang, xmlLang, guess, sampleWords,
	     parts: [{ selector, tag, lang, text, guess, flag }], total
	   }
	   `guess` reads up to PAGE_SAMPLE_WORDS words of the main content (the
	   main landmark, or the body), leaving out parts that declare a language
	   of their own. `parts` lists, capped at PART_CAP with `total` the true
	   count: elements whose lang differs from the page's primary language or
	   is not a valid tag ('invalid'), with the guess of their text
	   ('mismatched' when it confidently reads as another language); and
	   blocks of PART_MIN_WORDS words or more whose text confidently reads as
	   another language than the lang around them ('unmarked'). A passage in
	   the language most of the page reads as is not listed where the page
	   itself declares another: that is the page language check's finding. */
	function collectLanguage(doc) {
		const html = doc.documentElement;
		const lang = html.getAttribute('lang') || '';
		const xmlLang = html.getAttribute('xml:lang') || '';
		const page = checkLanguageTag(lang);
		const pagePrimary = canonical(page.primary);
		const parts = [];
		let total = 0;
		const add = row => {
			total += 1;
			if (parts.length < PART_CAP) parts.push(row);
		};

		// The page sample.
		const sampleRoot = doc.querySelector('main, [role="main"]') || doc.body;
		const sampled = [];
		let sampleCount = 0;
		let walked = 0;
		const blocks = sampleRoot ? Array.from(sampleRoot.querySelectorAll(BLOCK_SELECTOR)) : [];
		if (sampleRoot) blocks.unshift(sampleRoot);
		for (const block of blocks) {
			if (sampleCount >= PAGE_SAMPLE_WORDS || walked >= BLOCK_WALK_CAP) break;
			walked += 1;
			if (ScannerDomIdentity.isScannerOwn(block) || block.closest(SKIPPED)) continue;
			const holder = block.closest('[lang]');
			if (holder && holder !== html && canonical(checkLanguageTag(holder.getAttribute('lang')).primary) !== pagePrimary) continue;
			const text = ownText(block);
			if (!text || !shown(block)) continue;
			sampled.push(text);
			sampleCount += wordsOf(text).length;
		}
		const guess = guessLanguage(sampled.join(' '));
		const pageReads = guess.confident ? canonical(guess.language) : '';

		// Elements that declare a language of their own.
		doc.querySelectorAll('body [lang]').forEach(el => {
			if (ScannerDomIdentity.isScannerOwn(el) || el.closest(SKIPPED)) return;
			const value = el.getAttribute('lang');
			const check = checkLanguageTag(value);
			if (check.state === 'missing') return;
			const different = check.state !== 'valid' || canonical(check.primary) !== pagePrimary;
			if (!different) return;
			const text = cut(el.textContent, 4000);
			if (!text && check.state === 'valid') return;
			const textGuess = guessLanguage(text);
			let flag = '';
			if (check.state !== 'valid') flag = 'invalid';
			else if (compareLanguage(value, textGuess) === 'differs') flag = 'mismatched';
			add({ selector: ScannerDomIdentity.cssPathFor(el), tag: el.tagName.toLowerCase(), lang: value, text: cut(text), guess: textGuess.confident ? textGuess.language : '', flag });
		});

		// Longer passages that read as another language than the one around them.
		walked = 0;
		const body = doc.body;
		const candidates = body ? body.querySelectorAll(BLOCK_SELECTOR) : [];
		for (const block of candidates) {
			if (walked >= BLOCK_WALK_CAP) break;
			walked += 1;
			if (ScannerDomIdentity.isScannerOwn(block) || block.closest(SKIPPED)) continue;
			const text = ownText(block);
			if (wordsOf(text).length < PART_MIN_WORDS || !shown(block)) continue;
			const holder = block.closest('[lang]');
			const around = holder ? holder.getAttribute('lang') : '';
			const textGuess = guessLanguage(text);
			if (compareLanguage(around, textGuess) !== 'differs') continue;
			if ((!holder || holder === html) && pageReads && canonical(textGuess.language) === pageReads) continue;
			// A part already listed for its lang is not listed twice.
			if (block.hasAttribute('lang')) continue;
			add({ selector: ScannerDomIdentity.cssPathFor(block), tag: block.tagName.toLowerCase(), lang: around, text: cut(text), guess: textGuess.language, flag: 'unmarked' });
		}

		return { ok: true, lang, xmlLang, guess, sampleWords: sampleCount, parts, total };
	}

	return {
		GUESSED_LANGUAGES,
		PART_FLAGS,
		MIN_WORDS,
		PART_MIN_WORDS,
		checkLanguageTag,
		guessLanguage,
		compareLanguage,
		languageName,
		pageLanguageReading,
		languagePartsReading,
		collectLanguage,
	};
}));
