/* Auditpad Scanner — page-side context collection for the AI second-opinion
   features (catalogue F18 link text, F20 language of parts).

   This module is the ONLY part of the AI work that runs inside a page under
   test, so it is deliberately small and deliberately free of the AI client:
   it collects, caps and narrows, and hands plain data back to the worker.
   Nothing here builds a prompt, holds a key, or knows an endpoint.

   Two collectors and one deterministic narrowing pass:

   - collectLinkContexts(doc) starts from the SAME deterministic flags
     shared/check-detect.js already raises for scanner-generic-links, so the
     model is only ever asked for a second opinion on links a rule already
     flagged. It never widens that set.
   - collectLanguageRuns(doc) gathers passages of running text whose nearest
     ancestor declares no language of its own, together with the language the
     page declares.
   - narrowLanguageRuns(...) then drops the runs that are plainly English
     before anything leaves the machine. British English borrows heavily —
     cafe, cliche, rendezvous, per cent — and a model asked about every
     paragraph will flag those on nearly every page, so the loan-word list and
     the English function-word ratio do that filtering here, deterministically,
     where a smoke can pin it. What survives that cheap pass is then read by
     the vendored franc (extension/vendor/franc.js), which is the judge the
     model has to agree with: a passage franc reads as English never travels,
     and a verdict about one renders nothing.

   Pure DOM logic on the check-detect convention: no layout reads, no
   browser-only APIs, so the same functions run in a real page and in a
   Node/jsdom smoke. Loadable in the browser (global `ScannerAiPageContext`)
   and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./check-detect.js'), require('../vendor/franc.js'), require('./dom-identity.js'));
	} else {
		root.ScannerAiPageContext = factory(root.ScannerCheckDetect, root.FettleFranc, root.ScannerDomIdentity);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerCheckDetect, FettleFranc, ScannerDomIdentity) {
	'use strict';

	// The manifest's caps for the two features, restated where the collection
	// happens so a page can never hand back more than the declaration allows.
	const LINK_CAP = 20;
	const LINK_TEXT_CAP = 200;
	const RUN_CAP = 20;
	const RUN_TEXT_CAP = 300;
	const RUN_MIN_CHARS = 50;
	// F21's whole context: one sample of the page's main text, capped at the
	// manifest's 400 characters. One sample, never the page.
	const MAIN_SAMPLE_CAP = 400;
	// F23: the manifest's fifteen messages, three hundred characters each.
	const ERROR_CAP = 15;
	const ERROR_TEXT_CAP = 300;
	// F29: twenty candidate sentences, two hundred characters each.
	const SENTENCE_CAP = 20;
	const SENTENCE_TEXT_CAP = 200;
	const SENTENCE_MIN_CHARS = 12;
	// F34: five tables, and the cell text of their first two rows only.
	const TABLE_CAP = 5;
	const TABLE_ROW_SAMPLE = 2;
	const TABLE_CELL_CAP = 12;
	const TABLE_CELL_TEXT_CAP = 80;
	const TABLE_CAPTION_CAP = 200;
	// The alt-text context check: twenty images, three hundred characters of
	// alt text, two hundred of any one piece of surrounding text, and a file
	// name of eighty.
	const IMAGE_CAP = 20;
	const IMAGE_ALT_CAP = 300;
	const IMAGE_CONTEXT_CAP = 200;
	const IMAGE_NAME_CAP = 80;
	// Every image on a page, for the judgement that runs with a scan: the
	// detector's own ceiling, and a count of neighbouring images that stops
	// at twenty.
	const EVERY_IMAGE_CAP = 1000;
	const SIBLING_IMAGE_CAP = 20;
	// A pathological DOM must not make the walk quadratic (content-style.js).
	const WALK_CAP = 5000;

	const TEXT_BLOCK_TAGS = ['p', 'li', 'td', 'th', 'dd', 'dt', 'blockquote', 'figcaption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
	const SKIP_TAGS = ['script', 'style', 'noscript', 'template', 'code', 'pre', 'samp', 'kbd'];

	function normText(value) {
		return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
	}

	// The same selector builder every detector uses, so an advisory review
	// item can re-find its element exactly as a detected one does.
	function selectorFor(el) {
		try { return ScannerDomIdentity.cssPathFor(el); } catch (error) { return ''; }
	}

	function tagOf(el) {
		return el && el.tagName ? String(el.tagName).toLowerCase() : '';
	}

	function attrOf(el, name) {
		return String((el && el.getAttribute && el.getAttribute(name)) || '').trim();
	}

	/* Hidden from everyone, judged without layout. The check-detect
	   convention holds here: no getBoundingClientRect and no computed style,
	   so the same walk runs in a real page and under jsdom. An element hidden
	   only by a stylesheet class is missed, which is why every reading these
	   collectors feed is advisory and checked on the page by the auditor. */
	function hiddenFromEveryone(el) {
		let node = el;
		let depth = 0;
		while (node && node.nodeType === 1 && depth < 25) {
			if (node.hasAttribute && node.hasAttribute('hidden')) return true;
			if (attrOf(node, 'aria-hidden') === 'true') return true;
			if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrOf(node, 'style'))) return true;
			node = node.parentNode;
			depth += 1;
		}
		return false;
	}

	// ---- F18: link contexts -------------------------------------------------

	// The sentence a link sits in, capped. Falls back to the link's own text
	// when it has no block ancestor to read.
	function surroundingTextOf(el) {
		let node = el && el.parentNode;
		let depth = 0;
		while (node && node.nodeType === 1 && depth < 10) {
			if (TEXT_BLOCK_TAGS.indexOf(tagOf(node)) !== -1) return normText(node.textContent).slice(0, LINK_TEXT_CAP);
			node = node.parentNode;
			depth += 1;
		}
		return normText(el && el.textContent).slice(0, LINK_TEXT_CAP);
	}

	/* The destination's path only. The host, the query and the fragment all
	   stay on the machine: the declaration promises a path without the site
	   address, and a query string is where a session token would sit. */
	function destinationPathOf(el) {
		const raw = String((el && el.getAttribute && el.getAttribute('href')) || '').trim();
		if (!raw) return '';
		if (/^(?:mailto|tel|javascript):/i.test(raw)) return '';
		const withoutFragment = raw.split('#')[0].split('?')[0];
		const schemeMatch = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*(\/.*)?$/.exec(withoutFragment);
		if (schemeMatch) return schemeMatch[1] || '/';
		return withoutFragment;
	}

	function linkTextOf(el) {
		const text = normText(el && el.textContent);
		if (text) return text;
		const label = el && el.getAttribute ? el.getAttribute('aria-label') : '';
		return normText(label);
	}

	/* Every link the deterministic detector flagged, with the context the
	   model needs to read it as a screen-reader user would. `doc` is the page;
	   the detector is taken from check-detect so the candidate set here and
	   the scanner-generic-links needs-review item are the same set. */
	function collectLinkContexts(doc) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return [];
		const detector = ScannerCheckDetect && typeof ScannerCheckDetect.detectGenericLinks === 'function'
			? ScannerCheckDetect.detectGenericLinks
			: null;
		if (!detector) return [];
		let flagged = [];
		try { flagged = detector(doc) || []; } catch (error) { return []; }
		if (!flagged.length) return [];

		// How many links on the page share each normalised text, so the
		// "repeated Read more inside distinct list items" exception can be
		// judged rather than guessed.
		const counts = Object.create(null);
		let seen = 0;
		Array.prototype.forEach.call(doc.querySelectorAll('a[href]'), el => {
			if (seen >= WALK_CAP) return;
			seen += 1;
			const key = linkTextOf(el).toLowerCase();
			if (!key) return;
			counts[key] = (counts[key] || 0) + 1;
		});

		return flagged.slice(0, LINK_CAP).map((entry, index) => {
			const el = Array.isArray(entry) ? entry[0] : entry;
			const detectorNote = Array.isArray(entry) ? String(entry[1] || '') : '';
			const text = linkTextOf(el);
			return {
				index,
				text: text.slice(0, LINK_TEXT_CAP),
				surrounding: surroundingTextOf(el),
				path: destinationPathOf(el).slice(0, LINK_TEXT_CAP),
				sharedOnPage: (counts[text.toLowerCase()] || 0) > 1,
				detectorNote,
				selector: selectorFor(el),
				html: String((el && el.outerHTML) || '').slice(0, 500),
			};
		});
	}

	// ---- F20: language runs -------------------------------------------------

	// The primary subtag, lower-cased: en-GB and en are the same language for
	// the purposes of 3.1.2.
	function primaryLanguage(value) {
		return String(value || '').trim().toLowerCase().split(/[-_]/)[0];
	}

	function declaredLanguageOf(doc) {
		const root = doc && doc.documentElement;
		const attr = root && root.getAttribute ? root.getAttribute('lang') : '';
		return String(attr || '').trim();
	}

	// Does an ancestor already declare a different language? Then the author
	// has done the 3.1.2 work here and the passage is not a candidate.
	function alreadyDeclared(el, pageLanguage) {
		let node = el;
		let depth = 0;
		while (node && node.nodeType === 1 && depth < 25) {
			const attr = node.getAttribute ? node.getAttribute('lang') : '';
			if (attr) {
				const found = primaryLanguage(attr);
				if (found && found !== primaryLanguage(pageLanguage)) return true;
				return false;
			}
			node = node.parentNode;
			depth += 1;
		}
		return false;
	}

	function insideSkippedTag(el) {
		let node = el;
		let depth = 0;
		while (node && node.nodeType === 1 && depth < 25) {
			if (SKIP_TAGS.indexOf(tagOf(node)) !== -1) return true;
			node = node.parentNode;
			depth += 1;
		}
		return false;
	}

	/* F21's sample: the running text of the page's main region, in document
	   order, joined and cut at 400 characters. The main region first, then the
	   body — a page with no landmark still has text to read. Blocks that
	   already declare a language of their own are skipped, so a Welsh sidebar
	   on an English page cannot make the page look mis-declared. */
	function mainTextSampleOf(doc, declaredLanguage) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return '';
		const root = (typeof doc.querySelector === 'function'
			&& (doc.querySelector('main') || doc.querySelector('[role="main"]'))) || doc.body || null;
		if (!root || typeof root.querySelectorAll !== 'function') return '';
		const parts = [];
		let length = 0;
		let walked = 0;
		Array.prototype.forEach.call(root.querySelectorAll(TEXT_BLOCK_TAGS.join(',')), el => {
			if (length >= MAIN_SAMPLE_CAP || walked >= WALK_CAP) return;
			walked += 1;
			if (insideSkippedTag(el)) return;
			if (el.querySelector && el.querySelector(TEXT_BLOCK_TAGS.join(','))) return;
			if (alreadyDeclared(el, declaredLanguage)) return;
			const text = normText(el.textContent);
			if (!text) return;
			parts.push(text);
			length += text.length + 1;
		});
		return parts.join(' ').slice(0, MAIN_SAMPLE_CAP).trim();
	}

	/* Runs of 50 characters or more inside ordinary text blocks, in document
	   order, capped. Each run carries the index the model answers against and
	   the text verbatim, so the evidence quote can be checked against it.
	   The same walk also returns F21's one main-text sample, so the two
	   language features share a single read of the page. */
	function collectLanguageRuns(doc) {
		const declaredLanguage = declaredLanguageOf(doc);
		const mainTextSample = mainTextSampleOf(doc, declaredLanguage);
		const runs = [];
		if (!doc || typeof doc.querySelectorAll !== 'function') return { declaredLanguage, runs, mainTextSample };
		let walked = 0;
		Array.prototype.forEach.call(doc.querySelectorAll(TEXT_BLOCK_TAGS.join(',')), el => {
			if (runs.length >= RUN_CAP || walked >= WALK_CAP) return;
			walked += 1;
			if (insideSkippedTag(el)) return;
			// Only the block that owns the text: a <li> inside a <p> would
			// otherwise be reported twice, once nested inside its parent.
			if (el.querySelector && el.querySelector(TEXT_BLOCK_TAGS.join(','))) return;
			const text = normText(el.textContent);
			if (text.length < RUN_MIN_CHARS) return;
			if (alreadyDeclared(el, declaredLanguage)) return;
			runs.push({
				index: runs.length,
				text: text.slice(0, RUN_TEXT_CAP),
				selector: selectorFor(el),
				html: String((el && el.outerHTML) || '').slice(0, 500),
			});
		});
		return { declaredLanguage, runs, mainTextSample };
	}

	/* ---- The deterministic narrowing pass ----

	   Words that are ordinary British English however foreign they look. The
	   list is the criterion, not decoration: a passage whose only non-English
	   signal is one of these is English and never travels. */
	const LOAN_WORDS = [
		'cafe', 'cliche', 'rendezvous', 'per cent', 'debut', 'genre', 'naive',
		'facade', 'fiance', 'fiancee', 'resume', 'role', 'menu', 'restaurant',
		'chef', 'ballet', 'bouquet', 'entrepreneur', 'liaison', 'souvenir',
		'vice versa', 'ad hoc', 'et cetera', 'status quo', 'bona fide',
		'kindergarten', 'plaza', 'patio', 'siesta', 'pasta', 'pizza', 'opera',
	];

	// Common English function words. A passage carrying enough of these is
	// English whatever else it contains.
	const ENGLISH_FUNCTION_WORDS = [
		'the', 'and', 'of', 'to', 'in', 'is', 'are', 'was', 'were', 'for', 'on',
		'with', 'that', 'this', 'you', 'your', 'we', 'our', 'from', 'have',
		'has', 'not', 'can', 'will', 'at', 'by', 'as', 'be', 'it', 'or', 'an',
		'if', 'they', 'their', 'there', 'which', 'when', 'how', 'all', 'more',
	];

	/* A function-word identifier for the languages a British public-sector
	   page most often carries a passage of. This is the cheap pre-filter
	   only: it decides which passages are worth reading properly, and the
	   vendored franc then reads them. */
	const LANGUAGE_PROFILES = Object.freeze({
		fr: ['le', 'la', 'les', 'des', 'du', 'une', 'nous', 'vous', 'pour', 'dans', 'est', 'sont', 'avec', 'sur', 'qui', 'vos', 'votre', 'aux'],
		de: ['der', 'die', 'das', 'und', 'nicht', 'mit', 'ist', 'sind', 'ein', 'eine', 'auf', 'wir', 'sie', 'fur', 'werden', 'haben', 'oder', 'zu'],
		es: ['el', 'los', 'las', 'una', 'que', 'para', 'con', 'por', 'como', 'esta', 'son', 'del', 'usted', 'nuestro', 'puede'],
		it: ['il', 'lo', 'gli', 'che', 'per', 'sono', 'della', 'nel', 'anche', 'con', 'una', 'questo', 'essere'],
		pt: ['os', 'as', 'um', 'uma', 'que', 'para', 'com', 'por', 'como', 'esta', 'sao', 'você', 'voce', 'nao', 'mais'],
		nl: ['de', 'het', 'een', 'van', 'en', 'niet', 'met', 'voor', 'zijn', 'wordt', 'kunt', 'onze'],
		cy: ['yn', 'ac', 'ar', 'gyda', 'mae', 'wedi', 'oedd', 'cael', 'bod', 'eich', 'gan', 'neu', 'os'],
		pl: ['nie', 'jest', 'się', 'sie', 'aby', 'oraz', 'dla', 'przez', 'można', 'mozna', 'lub', 'jako'],
	});

	// Whole scripts that settle the question without a word list: a passage
	// written in one of these is not English however it parses.
	const SCRIPT_CLASSES = Object.freeze([
		{ code: 'cyrillic', pattern: /[Ѐ-ӿ]/ },
		{ code: 'greek', pattern: /[Ͱ-Ͽ]/ },
		{ code: 'arabic', pattern: /[؀-ۿ]/ },
		{ code: 'hebrew', pattern: /[֐-׿]/ },
		{ code: 'cjk', pattern: /[一-鿿぀-ヿ가-힯]/ },
	]);

	// Letters that never appear in ordinary British English spelling.
	const NON_ENGLISH_LETTERS = /[À-ÿĀ-ſͰ-ϿЀ-ӿ֐-׿؀-ۿ一-鿿぀-ヿ가-힯]/;

	/* The names a model answers with, mapped to the codes this module
	   compares in, so a model's answer and franc's answer can be required to
	   agree. One entry per language rather than per script: a verdict may
	   only name a language both readings settled on, and a Russian bucket
	   holding Macedonian would let it name the wrong one.

	   Matching is whole-word (see languageCode), so "Malayalam" never
	   answers to "Malay" and "Scottish Gaelic" resolves on its second word
	   without colliding with Irish. */
	const LANGUAGE_NAMES = Object.freeze({
		cy: ['cy', 'welsh', 'cymraeg'],
		ga: ['ga', 'irish', 'gaeilge'],
		gd: ['gd', 'gaelic', 'gàidhlig', 'gaidhlig'],
		br: ['br', 'breton', 'brezhoneg'],
		fr: ['fr', 'french', 'français', 'francais'],
		de: ['de', 'german', 'deutsch'],
		nl: ['nl', 'dutch', 'nederlands', 'flemish'],
		es: ['es', 'spanish', 'español', 'espanol', 'castilian'],
		it: ['it', 'italian', 'italiano'],
		pt: ['pt', 'portuguese', 'português', 'portugues'],
		ca: ['ca', 'catalan', 'català', 'catala'],
		gl: ['gl', 'galician', 'galego'],
		eu: ['eu', 'basque', 'euskara'],
		ro: ['ro', 'romanian', 'română', 'romana'],
		mt: ['mt', 'maltese', 'malti'],
		pl: ['pl', 'polish', 'polski'],
		cs: ['cs', 'czech', 'čeština', 'cestina'],
		sk: ['sk', 'slovak', 'slovenčina', 'slovencina'],
		sl: ['sl', 'slovene', 'slovenian', 'slovenščina'],
		hr: ['hr', 'croatian', 'hrvatski'],
		bs: ['bs', 'bosnian', 'bosanski'],
		sr: ['sr', 'serbian', 'srpski'],
		hu: ['hu', 'hungarian', 'magyar'],
		da: ['da', 'danish', 'dansk'],
		sv: ['sv', 'swedish', 'svenska'],
		nb: ['nb', 'no', 'norwegian', 'norsk'],
		is: ['is', 'icelandic', 'íslenska', 'islenska'],
		fi: ['fi', 'finnish', 'suomi'],
		et: ['et', 'estonian', 'eesti'],
		lv: ['lv', 'latvian', 'latviešu', 'latviesu'],
		lt: ['lt', 'lithuanian', 'lietuvių', 'lietuviu'],
		sq: ['sq', 'albanian', 'shqip'],
		tr: ['tr', 'turkish', 'türkçe', 'turkce'],
		af: ['af', 'afrikaans'],
		id: ['id', 'indonesian', 'bahasa indonesia'],
		ms: ['ms', 'malay', 'bahasa melayu'],
		tl: ['tl', 'tagalog', 'filipino'],
		ceb: ['ceb', 'cebuano'],
		vi: ['vi', 'vietnamese', 'tiếng việt'],
		so: ['so', 'somali', 'soomaali'],
		sw: ['sw', 'swahili', 'kiswahili'],
		ha: ['ha', 'hausa'],
		yo: ['yo', 'yoruba'],
		ig: ['ig', 'igbo'],
		zu: ['zu', 'zulu', 'isizulu'],
		xh: ['xh', 'xhosa', 'isixhosa'],
		sn: ['sn', 'shona'],
		hi: ['hi', 'hindi'],
		mr: ['mr', 'marathi'],
		ne: ['ne', 'nepali'],
		bn: ['bn', 'bengali', 'bangla'],
		pa: ['pa', 'punjabi', 'panjabi'],
		gu: ['gu', 'gujarati'],
		ta: ['ta', 'tamil'],
		te: ['te', 'telugu'],
		kn: ['kn', 'kannada'],
		ml: ['ml', 'malayalam'],
		si: ['si', 'sinhala', 'sinhalese'],
		th: ['th', 'thai'],
		km: ['km', 'khmer', 'cambodian'],
		lo: ['lo', 'lao', 'laotian'],
		my: ['my', 'burmese', 'myanmar'],
		am: ['am', 'amharic'],
		ti: ['ti', 'tigrinya'],
		ka: ['ka', 'georgian'],
		hy: ['hy', 'armenian'],
		kk: ['kk', 'kazakh'],
		uz: ['uz', 'uzbek'],
		az: ['az', 'azerbaijani', 'azeri'],
		ru: ['ru', 'russian'],
		uk: ['uk', 'ukrainian'],
		be: ['be', 'belarusian'],
		bg: ['bg', 'bulgarian'],
		mk: ['mk', 'macedonian'],
		el: ['el', 'greek', 'ελληνικά'],
		ar: ['ar', 'arabic'],
		ur: ['ur', 'urdu'],
		fa: ['fa', 'persian', 'farsi', 'dari'],
		ps: ['ps', 'pashto', 'pushto'],
		ug: ['ug', 'uyghur', 'uighur'],
		ku: ['ku', 'kurdish', 'sorani'],
		he: ['he', 'iw', 'hebrew'],
		yi: ['yi', 'yiddish'],
		zh: ['zh', 'chinese', 'mandarin', 'cantonese'],
		ja: ['ja', 'japanese'],
		ko: ['ko', 'korean'],
		// Last, and spelled out rather than abbreviated: the bare subtag would
		// match inside other language names, and the primary-subtag comparison
		// already settles 'en', 'en-GB' and 'en-US'.
		en: ['english'],
	});

	/* ---- franc, the corroborating judge ----

	   The vendored identifier in extension/vendor/franc.js reads every run
	   the cheap pre-filter kept, locally, before anything travels. franc
	   answers in ISO 639-3, except for scripts it holds no trigram tables
	   for, where it answers with the script's own code. Both forms are
	   mapped here to the vocabulary a model's answer resolves into, so the
	   two readings can be compared directly.

	   The keys of this table are also the whole of what franc is allowed to
	   answer: they are passed as franc's own `only` option. That is what
	   keeps the complete build from offering Scots for plain English, and it
	   is why the table is a list of languages a British public-sector page
	   plausibly carries rather than all four hundred franc knows. */
	const FRANC_CODES = Object.freeze({
		eng: 'en',
		cym: 'cy', gle: 'ga', gla: 'gd', bre: 'br',
		fra: 'fr', deu: 'de', nld: 'nl', spa: 'es', ita: 'it', por: 'pt',
		cat: 'ca', glg: 'gl', eus: 'eu', ron: 'ro', mlt: 'mt',
		pol: 'pl', ces: 'cs', slk: 'sk', slv: 'sl',
		hrv: 'hr', bos: 'bs', srp: 'sr', hun: 'hu',
		dan: 'da', swe: 'sv', nob: 'nb', nno: 'nb', isl: 'is', fin: 'fi',
		ekk: 'et', lvs: 'lv', lit: 'lt', als: 'sq', tur: 'tr', afr: 'af',
		ind: 'id', zlm: 'ms', tgl: 'tl', ceb: 'ceb', vie: 'vi',
		som: 'so', swh: 'sw', hau: 'ha', yor: 'yo', ibo: 'ig',
		zul: 'zu', xho: 'xh', sna: 'sn',
		hin: 'hi', mar: 'mr', npi: 'ne',
		ben: 'bn', pan: 'pa', pnb: 'pa', guj: 'gu', tam: 'ta', tel: 'te',
		kan: 'kn', mal: 'ml', sin: 'si', tha: 'th', khm: 'km', lao: 'lo',
		mya: 'my', amh: 'am', tir: 'ti', kat: 'ka', hye: 'hy',
		kaz: 'kk', uzn: 'uz', azj: 'az',
		rus: 'ru', ukr: 'uk', bel: 'be', bul: 'bg', mkd: 'mk',
		ell: 'el',
		arb: 'ar', urd: 'ur', pes: 'fa', prs: 'fa', pbu: 'ps',
		uig: 'ug', ckb: 'ku',
		heb: 'he', ydd: 'yi',
		cmn: 'zh', jpn: 'ja', kor: 'ko',
	});

	const FRANC_ONLY = Object.freeze(Object.keys(FRANC_CODES));

	/* franc's own stated weakness: it needs a reasonable amount of text, and
	   it is unreliable below about twenty characters. franc's `minLength`
	   only refuses under ten, so the stricter floor is applied here, against
	   the text franc actually scores — its own cleaning drops punctuation and
	   digits, so a fifty-character run of reference numbers leaves it almost
	   nothing to read. Under the floor the reading is 'und': the run still
	   goes for a second opinion, but franc corroborates no name for it. */
	const FRANC_MIN_RELIABLE_CHARS = 20;
	const FRANC_SCORED = /[!-@]+/g;

	// The characters franc scores, after its own cleaning pass.
	function francScorableLength(text) {
		return String(text || '').replace(FRANC_SCORED, ' ').replace(/\s+/g, ' ').trim().length;
	}

	/* One run as franc reads it, in this module's vocabulary:
	     'en'      — franc reads it as English; it never travels
	     '<code>'  — franc names a language this module can compare
	     'und'     — franc could not settle it, or the run is too short to ask
	     ''        — franc is not loaded here, so there is nothing to corroborate
	   The empty reading is deliberately distinct from 'und': an undecided
	   franc still lets an unnamed verdict through, an absent franc lets
	   nothing through at all. */
	function francReading(text) {
		if (!FettleFranc || typeof FettleFranc.franc !== 'function') return '';
		const value = String(text || '');
		if (francScorableLength(value) < FRANC_MIN_RELIABLE_CHARS) return 'und';
		const answer = FettleFranc.franc(value, { only: FRANC_ONLY });
		return FRANC_CODES[answer] || 'und';
	}

	function wordsOf(text) {
		return String(text || '').toLowerCase().split(/[^A-Za-zÀ-ɏĀ-ſ]+/).filter(Boolean);
	}

	// The text with every recognised loan word removed, so a passage whose
	// only foreign-looking content is "cafe" carries no signal at all.
	function withoutLoanWords(text) {
		let stripped = String(text || '').toLowerCase();
		LOAN_WORDS.forEach(word => {
			stripped = stripped.split(word).join(' ');
		});
		return stripped;
	}

	/* One run's reading before any model sees it:
	     { verdict: 'english' }                    — plainly English; never sent
	     { verdict: 'candidate', language: code }  — worth a second opinion
	   `language` is one of the profile codes, a script class, or 'unknown'
	   when the letters look foreign but no profile claims them. Exposed so a
	   smoke can pin the loan-word rule and the identifier directly. */
	function identifyRun(text) {
		const stripped = withoutLoanWords(text);
		const script = SCRIPT_CLASSES.find(entry => entry.pattern.test(stripped));
		if (script) return { verdict: 'candidate', language: script.code };
		const words = wordsOf(stripped);
		if (!words.length) return { verdict: 'english', language: 'en' };
		const english = words.filter(word => ENGLISH_FUNCTION_WORDS.indexOf(word) !== -1).length;
		const scores = Object.keys(LANGUAGE_PROFILES).map(code => ({
			code,
			hits: words.filter(word => LANGUAGE_PROFILES[code].indexOf(word) !== -1).length,
		})).sort((a, b) => b.hits - a.hits);
		const best = scores[0];
		const englishRatio = english / words.length;
		const hasForeignLetters = NON_ENGLISH_LETTERS.test(stripped);
		if (!hasForeignLetters && (!best || best.hits === 0)) return { verdict: 'english', language: 'en' };
		// A passage built mostly of English function words is English even
		// when it quotes a foreign name or a borrowed phrase.
		if (englishRatio >= 0.15 && (!best || best.hits <= 1)) return { verdict: 'english', language: 'en' };
		if (best && best.hits >= 2 && best.hits > english) return { verdict: 'candidate', language: best.code };
		if (hasForeignLetters && englishRatio < 0.15) return { verdict: 'candidate', language: best && best.hits > 0 ? best.code : 'unknown' };
		return { verdict: 'english', language: 'en' };
	}

	// The earlier verdict-only reading, kept for the smokes that pin the
	// loan-word rule by verdict alone.
	function classifyRun(text) {
		return identifyRun(text).verdict;
	}

	/* The model's free-text language name, resolved to this module's
	   vocabulary. '' means the name matched nothing we can compare.

	   Whole words only: an answer of "Scottish Gaelic" or "Welsh (Cymraeg)"
	   resolves on one of its words, while "Malayalam" cannot answer to
	   "Malay" and "Serbian" cannot answer to "Serb". Aliases that are
	   themselves several words are compared against the whole answer. */
	function languageCode(name) {
		const value = String(name || '').trim().toLowerCase();
		if (!value) return '';
		const words = value.split(/[^a-zÀ-ɏͰ-Ͽ]+/).filter(Boolean);
		const matches = alias => (alias.indexOf(' ') !== -1
			? value.indexOf(alias) !== -1
			: value === alias || words.indexOf(alias) !== -1);
		const found = Object.keys(LANGUAGE_NAMES).find(code => LANGUAGE_NAMES[code].some(matches));
		return found || '';
	}

	/* What a model verdict is allowed to become, given what franc read.

	   Two separate questions, and the second never reopens the first:
	     - is the passage foreign at all? franc and the model have to agree,
	       so a passage franc read as English renders nothing however
	       confident the model is, and so does a passage no franc read;
	     - which language is it? only a name both readings settle on is
	       shown. An undecided franc, or a franc that named a different
	       language, still renders — as a passage in another language, with
	       no name on it. */
	function languageVerdict(francLanguage, modelLanguageName) {
		const reading = String(francLanguage || '');
		if (reading === '' || reading === 'en') return { renders: false, named: '' };
		if (reading === 'und') return { renders: true, named: '' };
		const model = languageCode(modelLanguageName);
		if (model !== '' && model === reading) return { renders: true, named: String(modelLanguageName || '').trim() };
		return { renders: true, named: '' };
	}

	// Kept as the plain question the render path asks first: do the two
	// readings agree that the passage is foreign at all.
	function languagesAgree(francLanguage, modelLanguageName) {
		return languageVerdict(francLanguage, modelLanguageName).renders;
	}

	/* Narrow the collected runs to those worth a second opinion, re-indexing
	   so the model answers against a compact list. Runs are returned in
	   document order with their original index kept as `sourceIndex` and a
	   stable `id` derived from it, so a verdict can be traced back to the
	   passage it came from rather than matched by position alone.

	   Two passes, both on this machine: the cheap function-word pre-filter
	   drops the plainly English passages, and franc then reads what is left.
	   A run franc reads as English stops here — it is the loan-word and
	   quoted-phrase case the criterion is full of, and it never travels. */
	function narrowLanguageRuns(runs) {
		const out = [];
		(runs || []).forEach(run => {
			if (out.length >= RUN_CAP) return;
			const reading = identifyRun(run && run.text);
			if (reading.verdict !== 'candidate') return;
			const text = String((run && run.text) || '').slice(0, RUN_TEXT_CAP);
			const francLanguage = francReading(text);
			if (francLanguage === 'en') return;
			const sourceIndex = Number.isInteger(run.index) ? run.index : out.length;
			out.push({
				index: out.length,
				sourceIndex,
				id: `run-${sourceIndex}`,
				suspectedLanguage: reading.language,
				francLanguage,
				text,
				selector: String(run.selector || ''),
				html: String(run.html || ''),
			});
		});
		return out;
	}

	/* ---- F23: the validation messages showing on the page ----

	   The auditor has already triggered real errors — that is the whole
	   reason this feature hangs off the forms stage rather than a static
	   scan. This collector reads what is on screen now: each shown message,
	   the field it belongs to, whether the two are joined programmatically,
	   and what the field declares it will accept. The value the auditor typed
	   is never read: the manifest excludes fieldValues, and nothing here
	   touches `value`. */

	const FIELD_SELECTOR = 'input, select, textarea, [role="textbox"], [role="combobox"], [role="spinbutton"], [role="searchbox"]';
	const ERROR_ROLE_SELECTOR = '[role="alert"], [role="alertdialog"], [aria-live="assertive"], [aria-live="polite"]';
	// Class names authors give a validation message. Bounded by separators so
	// "error-message" and "form-error" match while "terrorism" does not.
	const ERROR_CLASS = /(?:^|[\s_-])(?:error|errors|invalid|validation)(?:$|[\s_-])/i;
	// The containment pass below compares candidates with each other, so the
	// candidate set itself is bounded before it is walked.
	const ERROR_CANDIDATE_CAP = 60;

	// The label elements of the page, keyed by the field id each points at.
	function labelsByFieldId(doc) {
		const map = Object.create(null);
		if (!doc || typeof doc.querySelectorAll !== 'function') return map;
		Array.prototype.forEach.call(doc.querySelectorAll('label[for]'), label => {
			const target = attrOf(label, 'for');
			if (target && !map[target]) map[target] = label;
		});
		return map;
	}

	function idListOf(value) {
		return String(value || '').split(/\s+/).filter(Boolean);
	}

	// The field's visible label, by the routes an accessible name actually
	// takes: aria-label, aria-labelledby, a label element, then the field's
	// own placeholder as the last honest fallback.
	function fieldLabelOf(field, doc, labelsFor) {
		const ariaLabel = attrOf(field, 'aria-label');
		if (ariaLabel) return ariaLabel;
		const labelledBy = idListOf(attrOf(field, 'aria-labelledby'))
			.map(id => (doc.getElementById ? doc.getElementById(id) : null))
			.filter(Boolean)
			.map(el => normText(el.textContent))
			.filter(Boolean)
			.join(' ');
		if (labelledBy) return labelledBy;
		const id = attrOf(field, 'id');
		if (id && labelsFor[id]) return normText(labelsFor[id].textContent);
		const wrapping = field.closest ? field.closest('label') : null;
		if (wrapping) return normText(wrapping.textContent);
		return attrOf(field, 'placeholder');
	}

	function fieldTypeOf(field) {
		const tag = tagOf(field);
		if (tag === 'input') return (attrOf(field, 'type') || 'text').toLowerCase();
		if (tag) return tag;
		return attrOf(field, 'role') || 'control';
	}

	// What the field declares it will accept. Attribute names only — a
	// constraint is a fact about the markup, never about what was typed.
	function fieldConstraintsOf(field) {
		const constraints = [];
		if (field.hasAttribute && field.hasAttribute('required')) constraints.push('required');
		if (attrOf(field, 'aria-required') === 'true') constraints.push('required');
		const type = fieldTypeOf(field);
		if (type && type !== 'text') constraints.push(`type ${type}`);
		['pattern', 'minlength', 'maxlength', 'min', 'max', 'step', 'inputmode', 'autocomplete'].forEach(name => {
			const value = attrOf(field, name);
			if (value) constraints.push(`${name} ${value}`);
		});
		return constraints.filter((value, index, all) => all.indexOf(value) === index);
	}

	// Which field points at this message, and how. aria-errormessage is the
	// explicit join; aria-describedby is the one authors reach for far more
	// often, and both count as programmatically associated.
	function associationFor(messageEl, fields) {
		const id = attrOf(messageEl, 'id');
		if (!id) return { field: null, kind: '' };
		for (let index = 0; index < fields.length; index += 1) {
			const field = fields[index];
			if (idListOf(attrOf(field, 'aria-errormessage')).indexOf(id) !== -1) return { field, kind: 'aria-errormessage' };
		}
		for (let index = 0; index < fields.length; index += 1) {
			const field = fields[index];
			if (idListOf(attrOf(field, 'aria-describedby')).indexOf(id) !== -1) return { field, kind: 'aria-describedby' };
		}
		return { field: null, kind: '' };
	}

	/* The field a message sits beside when nothing joins the two. The closest
	   ancestor holding any field decides the group; inside it the field
	   immediately BEFORE the message wins, since a validation message follows
	   the field it is about. A message with no field before it takes the
	   first one after it. */
	const DOCUMENT_POSITION_PRECEDING = 2;

	function nearestFieldFor(messageEl) {
		let node = messageEl && messageEl.parentNode;
		let depth = 0;
		while (node && node.nodeType === 1 && depth < 6) {
			const fields = node.querySelectorAll ? Array.prototype.slice.call(node.querySelectorAll(FIELD_SELECTOR)) : [];
			if (fields.length) {
				let before = null;
				let after = null;
				fields.forEach(field => {
					if (typeof messageEl.compareDocumentPosition !== 'function') return;
					const position = messageEl.compareDocumentPosition(field);
					if (position & DOCUMENT_POSITION_PRECEDING) before = field;
					else if (!after) after = field;
				});
				return before || after || fields[0];
			}
			node = node.parentNode;
			depth += 1;
		}
		return null;
	}

	function collectErrorMessages(doc) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return [];
		const fields = Array.prototype.slice.call(doc.querySelectorAll(FIELD_SELECTOR));
		const labelsFor = labelsByFieldId(doc);

		const candidates = [];
		const seen = new Set();
		const consider = el => {
			if (!el || seen.has(el) || candidates.length >= ERROR_CANDIDATE_CAP) return;
			seen.add(el);
			candidates.push(el);
		};
		let walked = 0;
		Array.prototype.forEach.call(doc.querySelectorAll(ERROR_ROLE_SELECTOR), el => {
			if (walked >= WALK_CAP) return;
			walked += 1;
			consider(el);
		});
		Array.prototype.forEach.call(doc.querySelectorAll('[class]'), el => {
			if (walked >= WALK_CAP) return;
			walked += 1;
			if (ERROR_CLASS.test(attrOf(el, 'class'))) consider(el);
		});
		// An aria-errormessage target is a validation message by declaration,
		// whatever it is called or styled as.
		fields.forEach(field => {
			idListOf(attrOf(field, 'aria-errormessage')).forEach(id => {
				const el = doc.getElementById ? doc.getElementById(id) : null;
				if (el) consider(el);
			});
		});

		const out = [];
		candidates.forEach(el => {
			if (out.length >= ERROR_CAP) return;
			if (SKIP_TAGS.indexOf(tagOf(el)) !== -1) return;
			if (hiddenFromEveryone(el)) return;
			// A wrapper holding another candidate would send the same message
			// twice; the innermost element owns the text.
			if (candidates.some(other => other !== el && el.contains && el.contains(other))) return;
			const message = normText(el.textContent);
			if (!message) return;
			const association = associationFor(el, fields);
			const field = association.field || nearestFieldFor(el);
			out.push({
				index: out.length,
				message: message.slice(0, ERROR_TEXT_CAP),
				fieldLabel: field ? normText(fieldLabelOf(field, doc, labelsFor)).slice(0, ERROR_TEXT_CAP) : '',
				fieldType: field ? fieldTypeOf(field) : '',
				associated: association.kind !== '',
				associationKind: association.kind,
				fieldInvalid: field ? attrOf(field, 'aria-invalid') === 'true' : false,
				constraints: field ? fieldConstraintsOf(field) : [],
				selector: selectorFor(el),
				html: String((el && el.outerHTML) || '').slice(0, 500),
			});
		});
		return out;
	}

	/* ---- F29: sentences that may lean on a sense (1.3.3) ----

	   The pre-filter is the feature's cost control and its honesty control at
	   once: only sentences carrying a positional, shape, size, colour or
	   sound word can travel, so the great majority of a page never leaves the
	   machine and the model is never asked about text it could only guess at.

	   Deliberately generous on false positives — "the red form" is caught and
	   answered `no` — and deliberately silent on everything else. */
	const SENSORY_WORDS = new RegExp('\\b(?:'
		+ 'right|left|above|below|beneath|underneath|top|bottom|corner|centre|middle|'
		+ 'round|circular|square|rectangular|triangular|oval|curved|arrow|arrows|'
		+ 'red|green|blue|yellow|orange|purple|pink|grey|colour|coloured|colours|'
		+ 'beep|beeps|chime|tone|sound|sounds|audible|click(?:ing)? sound|'
		+ 'bigger|larger|smaller|taller|shorter|wider|narrower|shape|shaped|icon'
		+ ')\\b', 'i');

	function sentencesIn(text) {
		const matched = String(text || '').match(/[^.!?]+[.!?]*/g);
		return (matched || []).map(part => part.trim()).filter(Boolean);
	}

	/* Every candidate sentence in the page's ordinary text blocks, in
	   document order, capped. Exposed separately from the walk so a smoke can
	   pin the pre-filter on a plain string. */
	function isSensoryCandidate(sentence) {
		const value = String(sentence || '').trim();
		if (value.length < SENTENCE_MIN_CHARS) return false;
		return SENSORY_WORDS.test(value);
	}

	function collectSensorySentences(doc) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return [];
		const out = [];
		let walked = 0;
		Array.prototype.forEach.call(doc.querySelectorAll(TEXT_BLOCK_TAGS.join(',')), el => {
			if (out.length >= SENTENCE_CAP || walked >= WALK_CAP) return;
			walked += 1;
			if (insideSkippedTag(el)) return;
			if (hiddenFromEveryone(el)) return;
			// Only the block that owns the text, exactly as the language walk
			// does, so a list item inside a paragraph is never sent twice.
			if (el.querySelector && el.querySelector(TEXT_BLOCK_TAGS.join(','))) return;
			const selector = selectorFor(el);
			const html = String((el && el.outerHTML) || '').slice(0, 500);
			sentencesIn(normText(el.textContent)).forEach(sentence => {
				if (out.length >= SENTENCE_CAP) return;
				if (!isSensoryCandidate(sentence)) return;
				out.push({
					index: out.length,
					text: sentence.slice(0, SENTENCE_TEXT_CAP),
					selector,
					html,
				});
			});
		});
		return out;
	}

	/* ---- F34: the shape of each table (1.3.1) ----

	   The skeleton, never the markup. What travels is the tag structure and
	   the header signals — how many header cells, how many carry a scope, how
	   many data cells name their headers — plus the caption and the first two
	   rows' cell text. A table's full markup is exactly what the manifest's
	   900-character cap exists to keep on the machine. */
	function tableSkeletonOf(table) {
		const rows = Array.prototype.slice.call(table.querySelectorAll('tr'));
		const cells = Array.prototype.slice.call(table.querySelectorAll('th, td'));
		const headerCells = cells.filter(cell => tagOf(cell) === 'th');
		const firstRowCells = rows.length
			? Array.prototype.slice.call(rows[0].children).filter(cell => ['th', 'td'].indexOf(tagOf(cell)) !== -1)
			: [];
		const firstColumnCells = rows.map(row => {
			const kids = Array.prototype.slice.call(row.children).filter(cell => ['th', 'td'].indexOf(tagOf(cell)) !== -1);
			return kids[0] || null;
		}).filter(Boolean);
		const sections = ['caption', 'thead', 'tbody', 'tfoot', 'colgroup']
			.filter(name => table.querySelector && table.querySelector(name));
		return {
			tags: sections.length ? `table > ${sections.join(', ')}` : 'table',
			rowCount: rows.length,
			columnCount: firstRowCells.length,
			cellCount: cells.length,
			thCount: headerCells.length,
			thWithScope: headerCells.filter(cell => attrOf(cell, 'scope')).length,
			thWithId: headerCells.filter(cell => attrOf(cell, 'id')).length,
			cellsWithHeadersAttribute: cells.filter(cell => attrOf(cell, 'headers')).length,
			firstRowAllHeaders: firstRowCells.length > 0 && firstRowCells.every(cell => tagOf(cell) === 'th'),
			firstColumnAllHeaders: firstColumnCells.length > 1 && firstColumnCells.every(cell => tagOf(cell) === 'th'),
			hasCaption: sections.indexOf('caption') !== -1,
			hasSummaryAttribute: Boolean(attrOf(table, 'summary')),
			role: attrOf(table, 'role'),
			nestedTableCount: table.querySelectorAll ? table.querySelectorAll('table').length : 0,
		};
	}

	function collectTables(doc) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return [];
		const out = [];
		Array.prototype.forEach.call(doc.querySelectorAll('table'), table => {
			if (out.length >= TABLE_CAP) return;
			if (hiddenFromEveryone(table)) return;
			const rows = Array.prototype.slice.call(table.querySelectorAll('tr')).slice(0, TABLE_ROW_SAMPLE);
			const firstRows = rows.map(row => Array.prototype.slice.call(row.children)
				.filter(cell => ['th', 'td'].indexOf(tagOf(cell)) !== -1)
				.slice(0, TABLE_CELL_CAP)
				.map(cell => ({
					tag: tagOf(cell),
					scope: attrOf(cell, 'scope'),
					text: normText(cell.textContent).slice(0, TABLE_CELL_TEXT_CAP),
				})));
			const caption = table.querySelector ? table.querySelector('caption') : null;
			out.push({
				index: out.length,
				skeleton: tableSkeletonOf(table),
				caption: normText(caption && caption.textContent).slice(0, TABLE_CAPTION_CAP),
				firstRows,
				selector: selectorFor(table),
				html: String((table && table.outerHTML) || '').slice(0, 500),
			});
		});
		return out;
	}

	/* ---- images and the text around them (1.1.1) ----

	   Text only. What leaves the page for an image is its text alternative,
	   the file name without any part of its address, the caption or paragraph
	   beside it, the other text of a link it sits in, a size bucket, and the
	   flags shared/check-detect.js raised — the same records the alt-text
	   review items are built from, so the two can never disagree about which
	   images exist. Beside those go how the image is marked, the button or
	   figure or landmark it sits in, and how many images share its container.
	   No pixel is read here.

	   By default an image marked decorative with nothing flagged against it
	   is left out, and the cap is spent on images that carry wording. With
	   everyImage every image is returned, since the marking is then the thing
	   being judged. withAddress adds the file's address, its drawn and natural
	   sizes and whether it has loaded, for the worker's own use in fetching
	   the file; none of these is context for a request. */
	// A file name with every part of an address removed, whatever it is given.
	function fileNameOnly(value) {
		return ScannerCheckDetect && typeof ScannerCheckDetect.fileNameFromAddress === 'function'
			? ScannerCheckDetect.fileNameFromAddress(value)
			: '';
	}

	function nearestHeadingBefore(el, headings) {
		let found = '';
		for (let i = 0; i < headings.length; i += 1) {
			// 4 is Node.DOCUMENT_POSITION_FOLLOWING: the image follows the heading.
			if (!(headings[i].compareDocumentPosition(el) & 4)) break;
			const text = normText(headings[i].textContent);
			if (text) found = text;
		}
		return found;
	}

	function collectImageContexts(doc, options) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return [];
		const collector = ScannerCheckDetect && typeof ScannerCheckDetect.collectImageAltRecords === 'function'
			? ScannerCheckDetect.collectImageAltRecords
			: null;
		if (!collector) return [];
		// Whether alt text repeats nearby text is read by the alt-text flag's
		// own rule, so the context and the flag agree on every image.
		const sameWords = ScannerCheckDetect.comparable;
		// everyImage asks for every image the detector reads, the ones marked
		// decorative included, for a judgement of the marking itself.
		const everyImage = !!(options && options.everyImage);
		const withAddress = !!(options && options.withAddress);
		let records = [];
		try {
			records = collector(doc, { sizeOf: options && options.sizeOf, everyMarking: everyImage }) || [];
		} catch (error) { return []; }
		const headings = Array.prototype.slice.call(doc.querySelectorAll('h1, h2, h3, h4, h5, h6'), 0, WALK_CAP);
		return records
			.filter(record => everyImage || record.alt || record.flags.length)
			.slice(0, everyImage ? EVERY_IMAGE_CAP : IMAGE_CAP)
			.map((record, index) => {
				const el = record.el;
				// The paragraph the image sits in, else the text either side.
				const block = surroundingTextOf(el);
				const nearby = (block && block !== record.alt) ? block : record.adjacentText.join(' ');
				const role = String(record.role || '');
				const button = el.closest ? el.closest('button, [role="button"]') : null;
				const buttonText = button && button !== el ? controlTextOf(button) : '';
				const figure = el.closest ? el.closest('figure') : null;
				const altKey = sameWords(record.alt);
				const entry = {
					index,
					alt: record.alt.slice(0, IMAGE_ALT_CAP),
					altSource: record.altSource,
					element: record.kind,
					fileName: record.fileName.slice(0, IMAGE_NAME_CAP),
					caption: record.caption.slice(0, IMAGE_CONTEXT_CAP),
					nearbyText: normText(nearby).slice(0, IMAGE_CONTEXT_CAP),
					insideLink: record.insideLink,
					onlyContentOfLink: record.onlyContentOfLink,
					otherLinkText: record.otherLinkText.slice(0, IMAGE_CONTEXT_CAP),
					insideButton: !!button && button !== el,
					onlyContentOfButton: !!button && button !== el && !buttonText,
					otherButtonText: buttonText.slice(0, IMAGE_CONTEXT_CAP),
					inFigure: !!figure,
					hasCaption: !!record.caption,
					emptyAlt: !!record.hasAlt && !record.alt,
					role: (role === 'presentation' || role === 'none' || role === 'img') ? role : '',
					ariaHidden: !!record.ariaHidden,
					region: regionOf(el),
					siblingImages: siblingImageCountOf(el),
					repeatsNearbyText: !!altKey && altKey.length >= 3 && (
						record.adjacentText.some(value => sameWords(value) === altKey)
						|| sameWords(record.otherLinkText) === altKey
						|| sameWords(buttonText) === altKey
						|| sameWords(record.caption) === altKey),
					sizeBucket: record.sizeBucket,
					complex: record.complex,
					flags: record.flags.map(item => item.code),
					notes: record.flags.map(item => item.note.slice(0, IMAGE_CONTEXT_CAP)),
					heading: nearestHeadingBefore(el, headings).slice(0, IMAGE_CONTEXT_CAP),
					// The text of the elements aria-describedby names, and of the
					// element a same-page longdesc points at. A longdesc that
					// names another document is recorded as present and nothing
					// more: its address stays in the extension.
					describedBy: describedByTextOf(el, doc).slice(0, IMAGE_CONTEXT_CAP),
					longDescription: longDescriptionTextOf(el, doc).slice(0, IMAGE_CONTEXT_CAP),
					hasLongdesc: !!attrOf(el, 'longdesc'),
					selector: selectorFor(el),
					html: String((el && el.outerHTML) || '').slice(0, 500),
				};
				entry.markedDecorative = entry.emptyAlt || entry.ariaHidden
					|| entry.role === 'presentation' || entry.role === 'none';
				// Where the image file is, and how large it is drawn. These two
				// stay in the extension: the worker fetches the file itself, and
				// no request to an AI service is built from either.
				if (withAddress) {
					entry.address = imageAddressOf(el, record.kind);
					entry.width = record.size ? Number(record.size.width) || 0 : 0;
					entry.height = record.size ? Number(record.size.height) || 0 : 0;
					// Whether the drawn size was measured, so a measured size of
					// nothing reads as an image no one sees.
					entry.sized = !!record.size;
					// The file's own size once loaded, which tells a lazy-load
					// placeholder from the real image.
					entry.naturalWidth = Number(el && el.naturalWidth) || 0;
					entry.naturalHeight = Number(el && el.naturalHeight) || 0;
					entry.loaded = el && typeof el.complete === 'boolean' ? el.complete : true;
				}
				return entry;
			});
	}

	// The text of every element an aria-describedby reference names, in order.
	function describedByTextOf(el, doc) {
		const ids = attrOf(el, 'aria-describedby').split(/\s+/).filter(Boolean).slice(0, 5);
		return normText(ids.map(id => {
			const target = doc && typeof doc.getElementById === 'function' ? doc.getElementById(id) : null;
			return target ? target.textContent : '';
		}).join(' '));
	}

	// The text a longdesc carries only where it points at this same page.
	function longDescriptionTextOf(el, doc) {
		const value = attrOf(el, 'longdesc');
		if (value.charAt(0) !== '#' || value.length < 2) return '';
		const target = doc && typeof doc.getElementById === 'function' ? doc.getElementById(value.slice(1)) : null;
		return target ? normText(target.textContent) : '';
	}

	// The text a button offers besides its graphics, else the name it is given.
	function controlTextOf(control) {
		const outside = ScannerCheckDetect && typeof ScannerCheckDetect.textOutsideGraphics === 'function'
			? ScannerCheckDetect.textOutsideGraphics(control)
			: '';
		return normText(outside || attrOf(control, 'aria-label') || attrOf(control, 'title'));
	}

	const REGION_SELECTOR = 'header, nav, main, footer, aside, [role="banner"], [role="navigation"], [role="main"], [role="contentinfo"], [role="complementary"]';
	const REGION_BY_ROLE = { banner: 'header', navigation: 'nav', main: 'main', contentinfo: 'footer', complementary: 'aside' };

	// The nearest landmark the image sits in, as one of a closed set of words.
	function regionOf(el) {
		const found = el && el.closest ? el.closest(REGION_SELECTOR) : null;
		if (!found) return 'unknown';
		const role = attrOf(found, 'role').toLowerCase();
		if (REGION_BY_ROLE[role]) return REGION_BY_ROLE[role];
		const tag = tagOf(found);
		return ['header', 'nav', 'main', 'footer', 'aside'].indexOf(tag) !== -1 ? tag : 'unknown';
	}

	// How many other images share the image's container, capped: a card grid
	// or a gallery reads differently from one image on its own.
	function siblingImageCountOf(el) {
		const wrapper = (el && el.closest && el.closest('a[href], button, picture, figure')) || el;
		const container = wrapper && wrapper.parentElement;
		if (!container || !container.querySelectorAll) return 0;
		const count = container.querySelectorAll('img, svg, [role="img"]').length - 1;
		return Math.max(0, Math.min(count, SIBLING_IMAGE_CAP));
	}

	// The address of an image file a worker could fetch: http and https only.
	function imageAddressOf(el, kind) {
		if (kind !== 'img' && kind !== 'input') return '';
		const value = String((el && (el.currentSrc || el.src)) || '');
		return /^https?:\/\//i.test(value) || /^data:image\//i.test(value) ? value : '';
	}

	return {
		IMAGE_CAP,
		IMAGE_ALT_CAP,
		IMAGE_CONTEXT_CAP,
		IMAGE_NAME_CAP,
		EVERY_IMAGE_CAP,
		collectImageContexts,
		fileNameOnly,
		LINK_CAP,
		LINK_TEXT_CAP,
		RUN_CAP,
		RUN_TEXT_CAP,
		RUN_MIN_CHARS,
		MAIN_SAMPLE_CAP,
		ERROR_CAP,
		ERROR_TEXT_CAP,
		SENTENCE_CAP,
		SENTENCE_TEXT_CAP,
		TABLE_CAP,
		TABLE_CELL_TEXT_CAP,
		TABLE_CAPTION_CAP,
		LOAN_WORDS,
		LANGUAGE_PROFILES,
		FRANC_CODES,
		FRANC_ONLY,
		FRANC_MIN_RELIABLE_CHARS,
		collectLinkContexts,
		collectLanguageRuns,
		collectErrorMessages,
		collectSensorySentences,
		collectTables,
		isSensoryCandidate,
		sentencesIn,
		tableSkeletonOf,
		mainTextSampleOf,
		narrowLanguageRuns,
		classifyRun,
		identifyRun,
		francReading,
		francScorableLength,
		languageCode,
		languageVerdict,
		languagesAgree,
		destinationPathOf,
		primaryLanguage,
	};
}));
