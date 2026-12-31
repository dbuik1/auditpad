/* Auditpad Scanner — cheap "manual checks suggested" detectors.

   These are Scanner-native pseudo-rules, not axe-core rules: axe cannot
   judge link-text quality, spot a CAPTCHA, notice a paste-blocking
   attribute, read whether alt text is a file name, or measure a field's
   placeholder, so this module looks for the same signals a careful auditor
   would and packages each finding in the exact axe-rule shape
   shared/normalise.js already knows how to read (rule.id, rule.tags,
   rule.help, rule.helpUrl, rule.impact, rule.nodes[].target/html/
   failureSummary). The service worker feeds the returned rules into
   normaliseAxeResults as `incomplete` entries, so they ride the existing
   needs-review ("Manual checks suggested") pipeline unchanged — carry-over
   of resolutions across rescans, export as manual-check pointers, and so on
   all keep working for free.

   Pure DOM logic, no browser-only APIs: this runs both as a content script
   in a real page and inside a Node/jsdom smoke test, so nothing here may
   rely on layout (getBoundingClientRect, computed style, rendered size),
   matching shared/element-detect.js's convention exactly. Loadable in the
   browser (global `ScannerCheckDetect`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./dom-identity.js'));
	} else {
		root.ScannerCheckDetect = factory(root.ScannerDomIdentity);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerDomIdentity) {
	'use strict';

	// Re-exported so the AI link-text pass keeps its one call site; the
	// selector form itself belongs to shared/dom-identity.js.
	const cssPathFor = ScannerDomIdentity.cssPathFor;

	// Findings beyond this many nodes are still detected (the count that
	// matters for capping is the true total), but only the first NODE_CAP
	// become evidence nodes — the rest are summarised in the help text so the
	// loss is never silent.
	const NODE_CAP = 20;

	// -- small shared helpers -------------------------------------------------

	function isAriaHidden(el) {
		return !!el.getAttribute && el.getAttribute('aria-hidden') === 'true';
	}

	function textOf(el) {
		return (el.textContent || '').trim();
	}

	// The link's own trimmed text, falling back to its aria-label when the
	// visible text is empty (an aria-label-only link still needs its wording
	// judged the same way).
	function visibleTextOf(el) {
		const text = textOf(el);
		if (text) return text;
		const label = el.getAttribute && el.getAttribute('aria-label');
		return label ? label.trim() : '';
	}

	function buildNode(el, failureSummary) {
		return {
			target: [cssPathFor(el)],
			html: String(el.outerHTML || '').slice(0, 500),
			failureSummary,
		};
	}

	// Assemble one axe-rule-shaped pseudo-rule from an ordered list of
	// [element, failureSummary] pairs (already deduplicated at the element
	// level by the caller). Returns null when there is nothing to report —
	// the caller must only push a rule when it has at least one node.
	function makeRule(id, tags, help, helpUrl, entries) {
		const total = entries.length;
		if (!total) return null;
		const nodes = entries.slice(0, NODE_CAP).map(([el, summary]) => buildNode(el, summary));
		const cappedHelp = total > NODE_CAP ? `${help} (first ${NODE_CAP} shown).` : help;
		return {
			id,
			tags: tags.slice(),
			help: cappedHelp,
			helpUrl: helpUrl || '',
			impact: null,
			nodes,
		};
	}

	// -- scanner-generic-links (WCAG 2.4.4) ------------------------------------
	// Three signals, each reported at most once per anchor: a generic phrase
	// ("click here", "read more", ...), text that is just a raw URL, and
	// groups of two or more links sharing identical text but pointing at
	// different destinations. Anchors already flagged by the first two
	// signals are excluded from the third so one anchor never gets two nodes.

	const GENERIC_LINK_TEXT_RE = /^(click here|here|click|read more|more|learn more|find out more|see more|details|link|this page|this link)[.…]?$/i;
	const RAW_URL_LINK_TEXT_RE = /^(https?:\/\/|www\.)/i;

	function detectGenericLinks(doc) {
		const flagged = new Set();
		const entries = [];

		function flag(el, summary) {
			if (flagged.has(el)) return;
			flagged.add(el);
			entries.push([el, summary]);
		}

		const anchors = Array.prototype.filter.call(
			doc.querySelectorAll('a[href]'),
			el => !isAriaHidden(el)
		);

		// Signal 1 + 2: generic phrase, or text that is just a raw URL.
		anchors.forEach(el => {
			const text = visibleTextOf(el);
			if (!text) return;
			if (GENERIC_LINK_TEXT_RE.test(text)) {
				flag(el, `Generic link text: "${text}"`);
				return;
			}
			if (RAW_URL_LINK_TEXT_RE.test(text)) {
				flag(el, 'Link text is a raw URL.');
			}
		});

		// Signal 3: two or more links share identical normalised text but
		// point at different hrefs. Groups are computed over every anchor
		// (so the "at least 2 different hrefs" threshold is judged fairly),
		// but an anchor already flagged above is not given a second node.
		const groups = new Map();
		anchors.forEach(el => {
			const text = visibleTextOf(el);
			if (!text) return;
			const norm = text.toLowerCase();
			if (!groups.has(norm)) groups.set(norm, []);
			groups.get(norm).push({ el, href: (el.getAttribute('href') || '').trim() });
		});
		groups.forEach(items => {
			if (items.length < 2) return;
			const hrefs = new Set(items.map(item => item.href));
			if (hrefs.size < 2) return;
			items.forEach(({ el }) => {
				if (flagged.has(el)) return;
				const others = items.length - 1;
				flag(el, `Same link text as ${others} other link${others === 1 ? '' : 's'} pointing elsewhere: "${visibleTextOf(el)}"`);
			});
		});

		return entries;
	}

	// -- scanner-captcha (WCAG 3.3.8) ------------------------------------------
	// CAPTCHA services and markup are recognisable from markup alone: known
	// vendor scripts/iframes, the data-sitekey marker most widget-style
	// CAPTCHAs share, class/id names that say "captcha", and images whose
	// alt text or filename mentions it.

	const CAPTCHA_SRC_RE = /recaptcha|hcaptcha|turnstile|captcha/i;
	const CAPTCHA_NAME_RE = /captcha/i;

	function detectCaptcha(doc) {
		const flagged = new Set();
		const entries = [];

		function flag(el, summary) {
			if (flagged.has(el)) return;
			flagged.add(el);
			entries.push([el, summary]);
		}

		doc.querySelectorAll('iframe[src], script[src]').forEach(el => {
			const src = el.getAttribute('src') || '';
			if (CAPTCHA_SRC_RE.test(src)) {
				flag(el, `CAPTCHA service detected in the ${el.tagName.toLowerCase()}'s src attribute.`);
			}
		});

		doc.querySelectorAll('[data-sitekey]').forEach(el => {
			flag(el, 'Element carries a data-sitekey attribute, a common CAPTCHA widget marker.');
		});

		doc.querySelectorAll('[class], [id]').forEach(el => {
			const cls = el.getAttribute('class') || '';
			const id = el.getAttribute('id') || '';
			if (CAPTCHA_NAME_RE.test(cls) || CAPTCHA_NAME_RE.test(id)) {
				flag(el, 'Element class or id name mentions "captcha".');
			}
		});

		doc.querySelectorAll('img').forEach(el => {
			const alt = el.getAttribute('alt') || '';
			const src = el.getAttribute('src') || '';
			if (CAPTCHA_NAME_RE.test(alt) || CAPTCHA_NAME_RE.test(src)) {
				flag(el, 'Image alt text or filename mentions "captcha".');
			}
		});

		return entries;
	}

	// -- scanner-paste-blocking (WCAG 3.3.8) -----------------------------------
	// Attribute-based only, and deliberately so: a listener attached with
	// addEventListener() (rather than the onpaste="" attribute) cannot be
	// seen from the DOM alone, and guessing from other signals would not be
	// honest. This only ever catches the inline-attribute form of blocking.

	// Word-bounded so an unrelated identifier merely containing
	// "preventdefault" (e.g. a function name) does not read as paste-blocking.
	const PASTE_BLOCK_RE = /\breturn\s+false\b|\bpreventDefault\s*\(/i;

	function detectPasteBlocking(doc) {
		const entries = [];
		doc.querySelectorAll('input[onpaste], textarea[onpaste]').forEach(el => {
			const value = el.getAttribute('onpaste') || '';
			if (PASTE_BLOCK_RE.test(value)) {
				entries.push([el, 'The onpaste attribute appears to block pasting (return false or preventDefault).']);
			}
		});
		return entries;
	}

	// -- scanner-placeholder-contrast (WCAG 1.4.3) -----------------------------
	// Placeholder text needs the same contrast as any other text, and axe
	// reads only the field's own colour, so a pale placeholder in a field with
	// dark text passes. The colours come from options.placeholderPaintOf,
	// supplied by a caller that can read computed style; a placeholder it
	// cannot measure, or a caller that cannot supply it, reports nothing.

	const PLACEHOLDER_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number', 'textarea']);
	// Large text is 18 pt, or 14 pt bold, in CSS pixels. The same limits as
	// requiredRatio in shared/contrast.js, which is not injected with a scan.
	const LARGE_TEXT_PX = 24;
	const LARGE_BOLD_PX = 18.66;
	const BOLD_WEIGHT = 700;

	function detectPlaceholderContrast(doc, options) {
		const paintOf = options && options.placeholderPaintOf;
		if (typeof paintOf !== 'function') return [];
		const entries = [];
		doc.querySelectorAll('input[placeholder], textarea[placeholder]').forEach(el => {
			if (!PLACEHOLDER_TYPES.has(el.type)) return;
			// A filled field shows no placeholder, and the minimum does not
			// apply to text in an inactive control.
			if (el.value) return;
			if (el.matches(':disabled') || el.closest('[aria-disabled="true"], [inert]')) return;
			if (!/[\p{L}\p{N}]/u.test(el.getAttribute('placeholder') || '')) return;
			const paint = paintOf(el);
			if (!paint || !(paint.ratio >= 1)) return;
			const large = paint.fontSizePx >= LARGE_TEXT_PX || (paint.fontSizePx >= LARGE_BOLD_PX && paint.fontWeight >= BOLD_WEIGHT);
			const required = large ? 3 : 4.5;
			if (paint.ratio >= required) return;
			// Rounded down, so a placeholder just under the minimum never reads
			// as meeting it.
			const shown = (Math.floor(paint.ratio * 100) / 100).toFixed(2);
			entries.push([el, `The placeholder text has a contrast of ${shown}:1 and needs at least ${required}:1.`]);
		});
		return entries;
	}

	// -- scanner-alt-text, scanner-complex-image-alt (WCAG 1.1.1) --------------
	// Whether an image HAS a text alternative is the engine's job. These read
	// the wording of the alternative and the markup around the image for the
	// patterns that most often mean it is wrong: a file name, a placeholder,
	// a repeat of the caption, an empty alt where the image is all a link
	// holds. Nothing here sees the image, so every signal is a prompt to look
	// and each pattern is kept narrow enough to be worth the look.
	//
	// Rendered size is the one input the markup cannot give. It arrives
	// through options.sizeOf, supplied by a caller that can read layout, and
	// falls back to plain pixel width and height attributes — so this module
	// still reads no layout itself and the same rules run under jsdom.

	// A screen reader reads alt text as one unbroken announcement that cannot
	// be paused or stepped through, so past this length the detail belongs in
	// text the reader can navigate.
	const ALT_LONG_CHARS = 150;
	// Below this, the alt of a chart or diagram can only identify it; the
	// information has to be somewhere else.
	const ALT_COMPLEX_SHORT_CHARS = 100;
	// A caption this long is treated as a description in its own right.
	const CAPTION_DESCRIPTION_CHARS = 120;
	// Size buckets, in CSS pixels. Tiny is spacer and rule territory, where
	// any alt text is suspect; small is icon territory, where it is usual.
	const TINY_MAX_SIDE_PX = 8;
	const HAIRLINE_PX = 2;
	const SMALL_MAX_SIDE_PX = 48;
	const LARGE_MIN_SIDE_PX = 100;
	const LARGE_MIN_AREA_PX = 30000;
	const ALT_QUOTE_CAP = 80;
	const IMAGE_SCAN_CAP = 1000;

	const IMAGE_EXTENSION_RE = /\.(?:jpe?g|png|gif|svg|webp|avif|bmp|tiff?|ico|heic|eps|psd)$/i;
	const CAMERA_NAME_RE = /^(?:img|dsc[nf]?|pxl|mvi|gopr|dji|dcim|scan|screen[-_ ]?shot|image|photo|pic|picture|untitled)[-_ ]?\d{3,}(?:[-_]\w+)*$/i;
	const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
	const REDUNDANT_OPENING_RE = /^(?:an?\s+|the\s+)?(image|picture|photo|photograph|graphic|pic)\s+(?:of|showing|shows)\b/i;
	const PLACEHOLDER_ALTS = [
		'image', 'img', 'photo', 'photograph', 'picture', 'pic', 'graphic', 'graphics',
		'logo', 'icon', 'untitled', 'alt', 'alt text', 'alternative text', 'spacer',
		'blank', 'placeholder', 'thumbnail', 'banner', 'figure', 'null', 'undefined',
		'none', 'n/a', 'tbc', 'tbd', 'todo', 'description', 'image description',
	];
	const PICTURE_WORD_ENDING_RE = /\b(?:logo|icon|image|photo|picture|graphic|banner|thumbnail)$/i;
	const SPACER_FILE_RE = /^(?:spacer|blank|pixel|transparent|clear|shim|dot[-_]?clear|1x1|empty)(?:[-_.]|$)/i;
	// Word-bounded, so "bitmap", "sitemap" and "photograph" do not read as a
	// map or a graph.
	const COMPLEX_WORD_RE = /\b(?:flow)?charts?\b|\bgraphs?\b|\bdiagrams?\b|\bmaps?\b|\binfographics?\b/i;
	const SITE_MAP_RE = /\bsite ?maps?\b/i;
	const DESCRIPTION_WORDING_RE = /\b(?:description|described|data table|table (?:below|above)|text (?:version|alternative|equivalent)|transcript|accessible version)\b/i;

	function normText(value) {
		return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
	}

	function tagOf(el) {
		return el && el.tagName ? String(el.tagName).toLowerCase() : '';
	}

	function attrText(el, name) {
		return normText(el && el.getAttribute ? el.getAttribute(name) : '');
	}

	// Letters and digits only, lower-cased: two strings that differ in case,
	// spacing or punctuation are the same announcement.
	function comparable(value) {
		return normText(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
	}

	function quoteAlt(value) {
		const text = normText(value);
		return text.length > ALT_QUOTE_CAP ? `${text.slice(0, ALT_QUOTE_CAP)}…` : text;
	}

	/* The file name alone: no scheme, no host, no folders, no query string
	   and no fragment. An inline data address has no name to give. */
	function fileNameFromAddress(value) {
		const raw = String(value === undefined || value === null ? '' : value).trim();
		if (!raw || /^(?:data|blob|javascript|about):/i.test(raw)) return '';
		const path = raw
			.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*/, '')
			.replace(/^\/\/[^/?#]*/, '')
			.split('#')[0].split('?')[0];
		let name = path.split(/[\\/]/).filter(Boolean).pop() || '';
		try { name = decodeURIComponent(name); } catch (error) { /* keep the encoded form */ }
		name = name.split(/[\\/]/).filter(Boolean).pop() || '';
		return name.slice(0, 120);
	}

	function labelledByText(el, doc) {
		const ids = String((el.getAttribute && el.getAttribute('aria-labelledby')) || '').split(/\s+/).filter(Boolean);
		if (!ids.length || !doc || typeof doc.getElementById !== 'function') return '';
		return normText(ids.map(id => {
			const target = doc.getElementById(id);
			return target ? target.textContent : '';
		}).join(' '));
	}

	function svgTitleOf(el) {
		const title = Array.prototype.find.call(el.children || [], child => tagOf(child) === 'title');
		return title ? normText(title.textContent) : '';
	}

	// Which kind of image this is, or '' when it is not one of the five the
	// alt-text checks read.
	function imageKindOf(el) {
		const tag = tagOf(el);
		if (tag === 'img') return 'img';
		if (tag === 'input') return String(el.getAttribute('type') || '').toLowerCase() === 'image' ? 'input' : '';
		if (tag === 'area') return el.hasAttribute('href') ? 'area' : '';
		if (tag === 'svg') return 'svg';
		return String(el.getAttribute('role') || '').toLowerCase() === 'img' ? 'role-img' : '';
	}

	// The text alternative and where it came from. `hasAlt` separates
	// alt="" — the author marking the image decorative — from no alt at all.
	function imageNameOf(el, kind, doc) {
		const labelled = labelledByText(el, doc);
		if (labelled) return { text: labelled, source: 'aria-labelledby', hasAlt: el.hasAttribute('alt') };
		const label = attrText(el, 'aria-label');
		if (label) return { text: label, source: 'aria-label', hasAlt: el.hasAttribute('alt') };
		if (kind === 'svg') {
			const title = svgTitleOf(el);
			return { text: title, source: title ? 'title-element' : 'none', hasAlt: false };
		}
		if (kind === 'role-img') return { text: '', source: 'none', hasAlt: false };
		if (!el.hasAttribute('alt')) return { text: '', source: 'none', hasAlt: false };
		return { text: attrText(el, 'alt'), source: 'alt', hasAlt: true };
	}

	function pixelAttribute(el, name) {
		const raw = String((el.getAttribute && el.getAttribute(name)) || '').trim();
		return /^\d+(?:\.\d+)?(?:px)?$/i.test(raw) ? parseFloat(raw) : NaN;
	}

	function imageSizeOf(el, sizeOf) {
		let width = NaN;
		let height = NaN;
		if (typeof sizeOf === 'function') {
			try {
				const measured = sizeOf(el);
				if (measured) { width = Number(measured.width); height = Number(measured.height); }
			} catch (error) { /* fall back to the attributes */ }
		}
		if (!(width > 0 && height > 0)) {
			width = pixelAttribute(el, 'width');
			height = pixelAttribute(el, 'height');
		}
		return (width > 0 && height > 0) ? { width: Math.round(width), height: Math.round(height) } : null;
	}

	function sizeBucketOf(size) {
		if (!size) return 'unknown';
		const longest = Math.max(size.width, size.height);
		const shortest = Math.min(size.width, size.height);
		if (longest <= TINY_MAX_SIDE_PX || shortest <= HAIRLINE_PX) return 'tiny';
		if (longest <= SMALL_MAX_SIDE_PX) return 'small';
		if (shortest >= LARGE_MIN_SIDE_PX && size.width * size.height >= LARGE_MIN_AREA_PX) return 'large';
		return 'medium';
	}

	// The text an element shows, leaving out what sits inside an svg (its
	// title and description are the image's name, not text beside it).
	function textOutsideGraphics(root) {
		let out = '';
		let budget = 400;
		(function walk(node) {
			Array.prototype.forEach.call(node.childNodes || [], child => {
				if (budget <= 0) return;
				budget -= 1;
				if (child.nodeType === 3) { out += child.nodeValue; return; }
				if (child.nodeType !== 1) return;
				if (['svg', 'script', 'style', 'noscript', 'template'].indexOf(tagOf(child)) !== -1) return;
				walk(child);
			});
		}(root));
		return normText(out);
	}

	function meaningfulSibling(node, direction) {
		let sibling = node[direction];
		while (sibling) {
			if (sibling.nodeType === 3 && normText(sibling.nodeValue)) return sibling;
			if (sibling.nodeType === 1 && ['script', 'style', 'br'].indexOf(tagOf(sibling)) === -1) return sibling;
			sibling = sibling[direction];
		}
		return null;
	}

	/* The node whose neighbours are the image's neighbours: the image itself,
	   or the wrapper it is the only content of, a few levels up at most. */
	function neighbourAnchorOf(el) {
		let node = el;
		for (let hop = 0; hop < 3; hop += 1) {
			if (meaningfulSibling(node, 'previousSibling') || meaningfulSibling(node, 'nextSibling')) break;
			const parent = node.parentNode;
			if (!parent || parent.nodeType !== 1 || ['body', 'html', 'main', 'figure'].indexOf(tagOf(parent)) !== -1) break;
			node = parent;
		}
		return node;
	}

	function siblingText(node) {
		if (!node) return '';
		return normText(node.nodeType === 3 ? node.nodeValue : node.textContent).slice(0, 600);
	}

	function adjacentTextsOf(el) {
		const anchor = neighbourAnchorOf(el);
		return [meaningfulSibling(anchor, 'previousSibling'), meaningfulSibling(anchor, 'nextSibling')]
			.map(siblingText).filter(Boolean);
	}

	function looksComplexImage(name, fileName) {
		const fromFile = String(fileName || '').replace(/\.[A-Za-z0-9]+$/, '').replace(/[^A-Za-z]+/g, ' ');
		if (SITE_MAP_RE.test(name) || SITE_MAP_RE.test(fromFile)) return false;
		return COMPLEX_WORD_RE.test(name) || COMPLEX_WORD_RE.test(fromFile);
	}

	// A mechanism that could carry a chart's information: a programmatic
	// description, a long caption, or a table, a disclosure or a description
	// link in the figure or straight after the image.
	function hasLongDescription(el, figure, caption, doc) {
		if (attrText(el, 'aria-details') || attrText(el, 'longdesc')) return true;
		const describedBy = String(el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
		if (describedBy.some(id => {
			const target = doc && typeof doc.getElementById === 'function' ? doc.getElementById(id) : null;
			return !!target && !!normText(target.textContent);
		})) return true;
		if (caption.length >= CAPTION_DESCRIPTION_CHARS) return true;
		const describes = node => {
			if (!node || node.nodeType !== 1) return false;
			if (['table', 'details'].indexOf(tagOf(node)) !== -1) return true;
			if (node.querySelector && node.querySelector('table, details')) return true;
			return DESCRIPTION_WORDING_RE.test(normText(node.textContent).slice(0, 600));
		};
		if (figure) {
			if (figure.querySelector('table, details')) return true;
			if (DESCRIPTION_WORDING_RE.test(caption)) return true;
		}
		const anchor = figure || neighbourAnchorOf(el);
		let next = anchor.nextElementSibling;
		for (let step = 0; step < 2 && next; step += 1) {
			if (describes(next)) return true;
			next = next.nextElementSibling;
		}
		return describes(anchor.previousElementSibling);
	}

	function looksLikeFileName(name) {
		if (IMAGE_EXTENSION_RE.test(name)) return true;
		if (CAMERA_NAME_RE.test(name)) return true;
		if (/\s/.test(name)) return false;
		if (UUID_RE.test(name)) return true;
		const letters = (name.match(/[A-Za-z]/g) || []).length;
		const digits = (name.match(/\d/g) || []).length;
		// Hash-like: one long run of letters and digits mixed together.
		if (/^[A-Za-z0-9]{12,}$/.test(name) && letters >= 3 && digits >= 3) return true;
		if (!letters) return false;
		// Words joined the way a file is named rather than the way a phrase
		// is written. A hyphenated phrase needs a digit as well to count.
		if (name.indexOf('_') !== -1) return true;
		return (name.match(/-/g) || []).length >= 2 && digits > 0;
	}

	function placeholderKindOf(name, rawAlt) {
		if (!name) return rawAlt ? 'blank' : '';
		if (!name.replace(/[\s._\-–—*|·•]+/g, '')) return 'blank';
		if (Array.from(name).length === 1) return 'single-character';
		return PLACEHOLDER_ALTS.indexOf(name.toLowerCase().replace(/[.:!…]+$/, '').trim()) !== -1 ? 'word' : '';
	}

	/* One record per image the alt-text checks read, in document order: its
	   text alternative, the markup context that says what the image is for,
	   and the flags the patterns above raised. Exported so the AI context
	   check (shared/ai-page-context.js) reads the same images and the same
	   flags rather than a second set that could drift from this one. */
	function collectImageAltRecords(doc, options) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return [];
		const sizeOf = options && options.sizeOf;
		const everyMarking = !!(options && options.everyMarking);
		const records = [];
		const emptyLinksSeen = new Set();
		const candidates = doc.querySelectorAll('img, input, area, svg, [role="img"]');

		Array.prototype.some.call(candidates, el => {
			if (records.length >= IMAGE_SCAN_CAP) return true;
			const kind = imageKindOf(el);
			if (!kind) return false;
			if (ScannerDomIdentity.isScannerOwn(el)) return false;
			if (el.closest('[hidden], noscript, template')) return false;
			// An image hidden from assistive technology is one way of marking
			// it decorative. The pattern checks leave it alone; a caller that
			// judges the marking itself asks for it with everyMarking.
			const ariaHidden = !!el.closest('[aria-hidden="true"]');
			if (ariaHidden && !everyMarking) return false;
			// A graphic inside an element already named as one image is part
			// of that image, not another.
			const imageAncestor = el.parentElement && el.parentElement.closest('[role="img"], svg');
			if (imageAncestor) return false;

			const named = imageNameOf(el, kind, doc);
			const name = named.text;
			const rawAlt = el.hasAttribute('alt') ? String(el.getAttribute('alt')) : '';
			const role = String(el.getAttribute('role') || '').toLowerCase();
			const markedWithoutAlt = everyMarking && (ariaHidden || role === 'presentation' || role === 'none');
			// No alt attribute and no name at all is a missing alternative,
			// which the engine reports; there is no wording here to read.
			if (!name && !named.hasAlt && !markedWithoutAlt) return false;

			const fileName = (kind === 'img' || kind === 'input')
				? fileNameFromAddress(el.getAttribute('src') || el.getAttribute('data-src'))
				: '';
			const size = imageSizeOf(el, sizeOf);
			const sizeBucket = sizeBucketOf(size);
			const link = kind === 'area' ? el : el.closest('a[href]');
			const linkOtherText = link && link !== el ? textOutsideGraphics(link) : '';
			const linkOwnName = link && link !== el
				? (attrText(link, 'aria-label') || labelledByText(link, doc) || attrText(link, 'title'))
				: '';
			const onlyContentOfLink = !!link && link !== el && !linkOtherText && !linkOwnName;
			const figure = el.closest('figure');
			const captionEl = figure ? figure.querySelector('figcaption') : null;
			const caption = captionEl ? normText(captionEl.textContent) : '';
			const adjacent = adjacentTextsOf(el);
			const insideControl = !!el.closest('a[href], button, [role="button"], [role="link"]');
			const complex = !!name && looksComplexImage(name, fileName);

			const flags = [];
			const flag = (code, note) => flags.push({ code, note });
			const quoted = `"${quoteAlt(name)}"`;

			if (name) {
				const placeholder = placeholderKindOf(name, rawAlt);
				if (placeholder === 'blank') {
					flag('blank-alt', 'The alt text holds only spaces or punctuation.');
				} else if (placeholder === 'single-character') {
					flag('placeholder-alt', `The alt text is a single character: ${quoted}.`);
				} else if (placeholder === 'word') {
					flag('placeholder-alt', `The alt text is a placeholder word: ${quoted}.`);
				} else if (looksLikeFileName(name)) {
					flag('file-name-alt', `The alt text looks like a file name: ${quoted}.`);
				}
				const opening = REDUNDANT_OPENING_RE.exec(name);
				if (opening) {
					flag('redundant-opening', `The alt text opens with "${opening[0].toLowerCase()}", which a screen reader already conveys by announcing an image: ${quoted}.`);
				}
				if (comparable(name).length >= 3) {
					if (caption && comparable(name) === comparable(caption)) {
						flag('repeats-caption', `The alt text repeats the caption word for word, which is then announced twice: ${quoted}.`);
					} else if (!insideControl && adjacent.some(value => comparable(value) === comparable(name))) {
						flag('repeats-adjacent-text', `The alt text repeats the text beside the image word for word, which is then announced twice: ${quoted}.`);
					}
				}
				if (name.length > ALT_LONG_CHARS) {
					flag('very-long-alt', `The alt text runs to ${name.length} characters, read out as one unbroken announcement.`);
				}
				if (onlyContentOfLink && !placeholder && PICTURE_WORD_ENDING_RE.test(name)) {
					flag('linked-image-describes-picture', `The image is the only content of a link, and its alt text describes the picture rather than where the link goes: ${quoted}.`);
				}
				if (role === 'presentation' || role === 'none') {
					flag('presentational-with-alt', `The image is marked as presentational, yet carries alt text: ${quoted}.`);
				} else if (sizeBucket === 'tiny') {
					flag('tiny-image-with-alt', `The image is ${size.width} by ${size.height} pixels, which suggests decoration, yet carries alt text: ${quoted}.`);
				} else if (SPACER_FILE_RE.test(fileName)) {
					flag('spacer-image-with-alt', `The file name suggests a spacer image, yet it carries alt text: ${quoted}.`);
				}
				if (complex && (kind === 'img' || kind === 'svg' || kind === 'role-img')
					&& name.length < ALT_COMPLEX_SHORT_CHARS
					&& !insideControl
					&& sizeBucket !== 'tiny' && sizeBucket !== 'small'
					&& !hasLongDescription(el, figure, caption, doc)) {
					flag('complex-image-short-alt', `The image looks like a chart, map or diagram, with short alt text and no longer description found nearby: ${quoted}.`);
				}
			} else {
				if (rawAlt) flag('blank-alt', 'The alt text holds only spaces or punctuation.');
				if (kind === 'img' && onlyContentOfLink && !emptyLinksSeen.has(link)) {
					// Another image in the same link may still give it a name.
					const namedElsewhere = Array.prototype.some.call(link.querySelectorAll('img, svg, [role="img"]'), other => {
						if (other === el) return false;
						const otherKind = imageKindOf(other);
						return !!otherKind && !!imageNameOf(other, otherKind, doc).text;
					});
					if (!namedElsewhere) {
						emptyLinksSeen.add(link);
						flag('linked-image-empty-alt', 'The image is the only content of a link and its alt text is empty, which leaves the link with no name.');
					}
				}
				if (kind === 'img' && !link && caption && sizeBucket === 'large') {
					flag('captioned-figure-empty-alt', 'A large image inside a captioned figure has empty alt text, which leaves the caption announced with no image.');
				}
			}

			records.push({
				el,
				kind,
				alt: name,
				altSource: named.source,
				hasAlt: named.hasAlt,
				role,
				ariaHidden,
				fileName,
				size,
				sizeBucket,
				insideLink: !!link,
				onlyContentOfLink,
				otherLinkText: linkOtherText || linkOwnName,
				caption,
				adjacentText: adjacent,
				complex,
				flags,
			});
			return false;
		});
		return records;
	}

	/* The two rules' entries. The chart-and-diagram signal is kept apart from
	   the rest: it belongs to the check on full text equivalents, the others
	   to the check on text alternatives, and an image can sit in both. */
	function detectAltText(doc, options) {
		const general = [];
		const complex = [];
		collectImageAltRecords(doc, options).forEach(record => {
			const ordinary = record.flags.filter(item => item.code !== 'complex-image-short-alt');
			const chart = record.flags.filter(item => item.code === 'complex-image-short-alt');
			if (ordinary.length) general.push([record.el, ordinary.map(item => item.note).join(' ')]);
			if (chart.length) complex.push([record.el, chart.map(item => item.note).join(' ')]);
		});
		return { general, complex };
	}

	/* Run every cheap detector against a Document, returning axe-rule-shaped
	   pseudo-rules ready to feed into ScannerNormalise.normaliseAxeResults as
	   `incomplete` entries. Each detector is wrapped individually so one bad
	   selector or unexpected markup cannot take the whole scan down, matching
	   shared/element-detect.js's detectPageElements convention. `options`
	   carries what only a caller with layout can add: sizeOf(element), the
	   rendered size the alt-text checks bucket, and placeholderPaintOf(element),
	   the { ratio, fontSizePx, fontWeight } of a field's placeholder or null
	   where it cannot be measured. */
	function detectManualCheckRules(doc, options) {
		const rules = [];

		try {
			const rule = makeRule(
				'scanner-generic-links',
				['wcag2a', 'wcag244'],
				'Some link text is generic, duplicated or a raw URL, so users navigating by a links list cannot tell where it goes.',
				'https://www.w3.org/WAI/WCAG22/Understanding/link-purpose-in-context.html',
				detectGenericLinks(doc)
			);
			if (rule) rules.push(rule);
		} catch (e) { /* swallow — a single detector failure must not abort the scan */ }

		try {
			const rule = makeRule(
				'scanner-captcha',
				['wcag22aa', 'wcag338'],
				'A CAPTCHA was detected, so signing in may depend on a cognitive test that some users cannot pass.',
				'https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html',
				detectCaptcha(doc)
			);
			if (rule) rules.push(rule);
		} catch (e) { /* swallow */ }

		try {
			const rule = makeRule(
				'scanner-paste-blocking',
				['wcag22aa', 'wcag338'],
				'A field appears to block pasted text, so users cannot fill it from a password manager and must retype the value.',
				'https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html',
				detectPasteBlocking(doc)
			);
			if (rule) rules.push(rule);
		} catch (e) { /* swallow */ }

		try {
			const rule = makeRule(
				'scanner-placeholder-contrast',
				['wcag2aa', 'wcag143'],
				'Some placeholder text has low contrast against its field, so users with low vision may not be able to read it.',
				'https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html',
				detectPlaceholderContrast(doc, options)
			);
			if (rule) rules.push(rule);
		} catch (e) { /* swallow */ }

		try {
			const altText = detectAltText(doc, options);
			const general = makeRule(
				'scanner-alt-text',
				['wcag2a', 'wcag111'],
				'Some image text alternatives look wrong for the image, so screen reader users may miss its purpose or hear clutter.',
				'https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html',
				altText.general
			);
			if (general) rules.push(general);
			const complex = makeRule(
				'scanner-complex-image-alt',
				['wcag2a', 'wcag111'],
				'A chart, map or diagram has short alt text and no longer description nearby, so its information may be unavailable without sight.',
				'https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html',
				altText.complex
			);
			if (complex) rules.push(complex);
		} catch (e) { /* swallow */ }

		return rules;
	}

	// detectGenericLinks is exported as well as used above: the AI link-text
	// second opinion (shared/ai-page-context.js) asks for context only for
	// the links this detector already flagged, so both surfaces read one
	// candidate set rather than two that can drift apart. The alt-text
	// records are exported for the same reason.
	return {
		NODE_CAP,
		ALT_LONG_CHARS,
		detectManualCheckRules,
		detectGenericLinks,
		collectImageAltRecords,
		detectAltText,
		comparable,
		fileNameFromAddress,
		textOutsideGraphics,
		sizeBucketOf,
		cssPathFor,
	};
}));
