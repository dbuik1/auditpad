/* Auditpad Scanner — page-element detection.
   While a scan runs, the Scanner looks for element types that need later
   manual accessibility review (images, forms, tables, custom widgets and so
   on) and records them per page. The detected type ids feed the Workbench's
   page-element inventory directly, so they MUST stay aligned with the
   Workbench's ELEMENT_TYPES table — never invent new inventory ids here.
   The same detectors also enumerate their matched elements for the on-page
   card's element walker (detectPageElementInstances), which additionally
   knows a few Scanner-internal walker-only kinds (WALKER_TYPE_IDS) that
   never enter the inventory.

   Pure DOM logic, no browser-only APIs: this runs both as a content script
   in a real page and inside a Node/jsdom smoke test, so nothing here may
   rely on layout (getBoundingClientRect, computed style, rendered size).
   Loadable in the browser (global `ScannerElementDetect`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerElementDetect = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// Must match the Workbench's ELEMENT_TYPES table, in the same order.
	const ELEMENT_TYPE_IDS = [
		'images',
		'complex-images',
		'icons',
		'video',
		'audio',
		'forms',
		'search',
		'tables',
		'tooltips',
		'carousels',
		'animation',
		'custom',
		'drag',
		'documents',
	];

	// -- small shared helpers -------------------------------------------------

	function isAriaHidden(el) {
		return !!el.getAttribute && el.getAttribute('aria-hidden') === 'true';
	}

	function classOf(el) {
		return (el.getAttribute && el.getAttribute('class') || '').toLowerCase();
	}

	function idOf(el) {
		return (el.getAttribute && el.getAttribute('id') || '').toLowerCase();
	}

	function textOf(el) {
		return (el.textContent || '').trim();
	}

	// -- per-type heuristics ---------------------------------------------------
	// Each detector takes a Document and returns the Set of matching
	// elements, deduplicated so one element can never inflate its own type's
	// count twice. detectPageElements reads the Set's size for the inventory
	// counts; detectPageElementInstances hands the elements themselves to the
	// on-page element walker. Kept as small named functions so heuristics can
	// be tuned individually without touching the others.

	// Meaningful images: img, [role=img], inline svg with a title/aria-label.
	// Excludes decorative images (empty alt) and anything aria-hidden.
	function detectImages(doc) {
		const matches = new Set();
		doc.querySelectorAll('img').forEach(el => {
			if (el.getAttribute('alt') === '') return;
			if (isAriaHidden(el)) return;
			matches.add(el);
		});
		doc.querySelectorAll('[role="img"]').forEach(el => {
			if (isAriaHidden(el)) return;
			matches.add(el);
		});
		doc.querySelectorAll('svg').forEach(el => {
			if (isAriaHidden(el)) return;
			const ariaLabel = el.getAttribute('aria-label');
			const titleEl = el.querySelector('title');
			const hasTitle = titleEl && textOf(titleEl);
			if ((ariaLabel && ariaLabel.trim()) || hasTitle) matches.add(el);
		});
		return matches;
	}

	// Charts/infographics/complex images: canvas used for drawing, an img/svg
	// whose filename or alt/label looks chart-like, or a figure whose caption
	// sits alongside an image (the common chart-plus-caption pattern).
	function detectComplexImages(doc) {
		const matches = new Set();
		const chartPattern = /chart|graph|diagram|map|infographic/i;
		doc.querySelectorAll('canvas').forEach(el => matches.add(el));
		doc.querySelectorAll('img').forEach(el => {
			const src = el.getAttribute('src') || '';
			const alt = el.getAttribute('alt') || '';
			if (chartPattern.test(src) || chartPattern.test(alt)) matches.add(el);
		});
		doc.querySelectorAll('svg').forEach(el => {
			const label = el.getAttribute('aria-label') || '';
			const titleEl = el.querySelector('title');
			const titleText = titleEl ? textOf(titleEl) : '';
			if (chartPattern.test(label) || chartPattern.test(titleText)) matches.add(el);
		});
		doc.querySelectorAll('figure').forEach(el => {
			const figcaption = el.querySelector('figcaption');
			const img = el.querySelector('img');
			if (figcaption && textOf(figcaption) && img) matches.add(el);
		});
		return matches;
	}

	function looksLikeIconFontGlyph(el) {
		if (!el.tagName) return false;
		const tag = el.tagName.toUpperCase();
		if (tag !== 'I' && tag !== 'SPAN') return false;
		const cls = classOf(el);
		return /(^|\s)fa-[\w-]+/.test(cls) || /(^|\s)icon(-[\w]+)?(\s|$)/.test(cls) || /-icon(\s|$)/.test(cls);
	}

	function hasIconClass(el) {
		const cls = classOf(el);
		return /(^|\s)fa-[\w-]+/.test(cls) || /(^|\s)icon(-[\w]+)?(\s|$)/.test(cls) || /-icon(\s|$)/.test(cls);
	}

	// Icon-only controls: a button/link whose visible text is empty and whose
	// content is only an svg/img/icon-font glyph, plus standalone icon-font
	// glyphs and small/marked-up img or svg icons used outside a control.
	// No layout is available in jsdom, so size signals come only from
	// explicit width/height attributes, never rendered dimensions.
	function detectIcons(doc) {
		const matches = new Set();
		const controlSelector = 'button, a[href], [role="button"], [role="link"]';

		doc.querySelectorAll(controlSelector).forEach(el => {
			if (textOf(el)) return;
			const hasGraphicChild = el.querySelector('svg, img');
			const hasIconFontChild = Array.from(el.children).some(looksLikeIconFontGlyph);
			if (hasGraphicChild || hasIconFontChild) matches.add(el);
		});

		doc.querySelectorAll('i, span').forEach(el => {
			if (!looksLikeIconFontGlyph(el)) return;
			if (el.closest(controlSelector)) return;
			matches.add(el);
		});

		doc.querySelectorAll('img, svg').forEach(el => {
			if (el.closest(controlSelector)) return;
			const width = parseInt(el.getAttribute('width'), 10);
			const height = parseInt(el.getAttribute('height'), 10);
			const smallSize = (Number.isFinite(width) && width > 0 && width <= 24)
				|| (Number.isFinite(height) && height > 0 && height <= 24);
			if (smallSize || hasIconClass(el)) matches.add(el);
		});

		return matches;
	}

	// Video: video elements, and iframes embedding known video hosts.
	function detectVideo(doc) {
		const matches = new Set();
		doc.querySelectorAll('video').forEach(el => matches.add(el));
		doc.querySelectorAll('iframe[src]').forEach(el => {
			const src = (el.getAttribute('src') || '').toLowerCase();
			if (/youtube|youtu\.be|vimeo|mediahopper|brightcove|wistia|vzaar/.test(src)) matches.add(el);
		});
		return matches;
	}

	// Audio: audio elements, and iframes embedding known audio/podcast hosts.
	function detectAudio(doc) {
		const matches = new Set();
		doc.querySelectorAll('audio').forEach(el => matches.add(el));
		doc.querySelectorAll('iframe[src]').forEach(el => {
			const src = (el.getAttribute('src') || '').toLowerCase();
			if (/soundcloud|spotify/.test(src)) matches.add(el);
		});
		return matches;
	}

	// Forms: form elements, plus any input/select/textarea that sits outside
	// a form (excluding hidden inputs, which carry no accessibility surface).
	function detectForms(doc) {
		const matches = new Set();
		doc.querySelectorAll('form').forEach(el => matches.add(el));
		doc.querySelectorAll('input, select, textarea').forEach(el => {
			if (el.closest('form')) return;
			const type = (el.getAttribute('type') || '').toLowerCase();
			if (el.tagName === 'INPUT' && type === 'hidden') return;
			matches.add(el);
		});
		return matches;
	}

	// Search / free-text boxes: search inputs and searchbox roles, fields
	// whose name/id/placeholder/aria-label mentions "search", and free-text
	// textareas (which the Workbench groups into the same review category).
	function detectSearch(doc) {
		const matches = new Set();
		doc.querySelectorAll('input').forEach(el => {
			const type = (el.getAttribute('type') || '').toLowerCase();
			if (type === 'search') {
				matches.add(el);
				return;
			}
			const signals = [
				el.getAttribute('name'),
				el.getAttribute('id'),
				el.getAttribute('placeholder'),
				el.getAttribute('aria-label'),
			].filter(Boolean).join(' ').toLowerCase();
			if (signals.indexOf('search') !== -1) matches.add(el);
		});
		doc.querySelectorAll('[role="searchbox"]').forEach(el => matches.add(el));
		doc.querySelectorAll('textarea').forEach(el => matches.add(el));
		return matches;
	}

	// Tables: table elements with more than one row (a single-row table is
	// almost always a layout artefact, not tabular data), plus ARIA table
	// and grid roles.
	function detectTables(doc) {
		const matches = new Set();
		doc.querySelectorAll('table').forEach(el => {
			if (el.querySelectorAll('tr').length > 1) matches.add(el);
		});
		doc.querySelectorAll('[role="table"], [role="grid"]').forEach(el => matches.add(el));
		return matches;
	}

	// Tooltips: explicit tooltip roles, a non-empty title attribute on an
	// interactive element, and aria-describedby references that resolve to a
	// tooltip-flavoured element.
	function detectTooltips(doc) {
		const matches = new Set();
		const interactiveSelector = 'a, button, input, select, textarea, [tabindex]';

		doc.querySelectorAll('[role="tooltip"]').forEach(el => matches.add(el));

		doc.querySelectorAll(interactiveSelector).forEach(el => {
			const title = el.getAttribute('title');
			if (title && title.trim()) matches.add(el);
		});

		doc.querySelectorAll('[aria-describedby]').forEach(el => {
			const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
			ids.some(id => {
				const target = doc.getElementById(id);
				if (!target) return false;
				const role = target.getAttribute('role');
				const cls = classOf(target);
				if (role === 'tooltip' || cls.indexOf('tooltip') !== -1) {
					matches.add(el);
					return true;
				}
				return false;
			});
		});

		return matches;
	}

	// Carousels: the ARIA carousel roledescription, or class/id name markers
	// used by common carousel libraries.
	function detectCarousels(doc) {
		const matches = new Set();
		const namePattern = /carousel|slider|swiper|glide|splide|slick/;

		doc.querySelectorAll('[aria-roledescription="carousel"]').forEach(el => matches.add(el));

		doc.querySelectorAll('[class], [id]').forEach(el => {
			if (namePattern.test(classOf(el)) || namePattern.test(idOf(el))) matches.add(el);
		});

		return matches;
	}

	// Animation: legacy marquee/blink, animated GIFs, class-name animation
	// markers, and autoplaying video. CSS animation/transition cannot be
	// computed without layout, so only these class/markup-based signals are
	// used.
	function detectAnimation(doc) {
		const matches = new Set();

		doc.querySelectorAll('marquee, blink').forEach(el => matches.add(el));

		doc.querySelectorAll('img').forEach(el => {
			const src = (el.getAttribute('src') || '').toLowerCase();
			if (/\.gif(\?|#|$)/.test(src)) matches.add(el);
		});

		doc.querySelectorAll('[class]').forEach(el => {
			if (/(^|\s)(animate|animated|parallax)(\s|$)/.test(classOf(el))) matches.add(el);
		});

		doc.querySelectorAll('video[autoplay]').forEach(el => matches.add(el));

		return matches;
	}

	// Custom controls: ARIA widget roles applied to non-native elements,
	// contenteditable regions, and div/span elements that are clearly wired
	// up as clickable custom controls (tabindex plus a click-ish class name).
	const CUSTOM_WIDGET_ROLES = [
		'button', 'checkbox', 'combobox', 'dialog', 'listbox', 'menu', 'menubar',
		'menuitem', 'radio', 'radiogroup', 'slider', 'spinbutton', 'switch',
		'tab', 'tablist', 'tabpanel', 'tree', 'treegrid',
	];

	function detectCustom(doc) {
		const matches = new Set();

		doc.querySelectorAll('div[role], span[role]').forEach(el => {
			const role = (el.getAttribute('role') || '').toLowerCase();
			if (CUSTOM_WIDGET_ROLES.indexOf(role) !== -1) matches.add(el);
		});

		doc.querySelectorAll('[contenteditable]').forEach(el => {
			const value = (el.getAttribute('contenteditable') || '').toLowerCase();
			if (value === '' || value === 'true') matches.add(el);
		});

		doc.querySelectorAll('div[tabindex], span[tabindex]').forEach(el => {
			if (/click|btn|button|toggle|control/.test(classOf(el))) matches.add(el);
		});

		return matches;
	}

	// Drag-and-drop / draggable controls (SC 2.5.7 dragging movements): only
	// explicit drag signals count, since this feeds an advisory element
	// inventory where over-detection is worse than under-detection. A bare
	// draggable attribute is not enough — only the literal draggable="true"
	// value counts, and the native browser drag default on unmarked img/a
	// elements is never treated as a drag affordance.
	function detectDrag(doc) {
		const matches = new Set();
		const classPattern = /(^|\s|-)(sortable|draggable|drag-handle|dragdrop|dnd)(\s|-|$)/;
		const idPattern = /sortable|draggable|dnd/;

		doc.querySelectorAll('[draggable]').forEach(el => {
			if (isAriaHidden(el)) return;
			if ((el.getAttribute('draggable') || '').toLowerCase() === 'true') matches.add(el);
		});

		doc.querySelectorAll('[ondragstart], [ondrop]').forEach(el => {
			if (isAriaHidden(el)) return;
			matches.add(el);
		});

		doc.querySelectorAll('[class], [id]').forEach(el => {
			if (isAriaHidden(el)) return;
			if (classPattern.test(classOf(el)) || idPattern.test(idOf(el))) matches.add(el);
		});

		doc.querySelectorAll('[aria-roledescription], [aria-grabbed]').forEach(el => {
			if (isAriaHidden(el)) return;
			const roleDescription = (el.getAttribute('aria-roledescription') || '').toLowerCase();
			if (roleDescription.indexOf('drag') !== -1 || el.hasAttribute('aria-grabbed')) matches.add(el);
		});

		return matches;
	}

	// Documents: links to common office/document formats (query strings
	// allowed after the extension), or link text that mentions "PDF".
	function detectDocuments(doc) {
		const matches = new Set();
		const extensionPattern = /\.(pdf|docx?|pptx?|xlsx?|rtf|odt)(?:[?#].*)?$/i;

		doc.querySelectorAll('a[href]').forEach(el => {
			const href = el.getAttribute('href') || '';
			if (extensionPattern.test(href) || /pdf/i.test(textOf(el))) matches.add(el);
		});

		return matches;
	}

	// -- walker-only types -----------------------------------------------------
	// The on-page card's element walker
	// also walks element kinds that are deliberately NOT inventory types: the
	// Workbench's ELEMENT_TYPES table is fixed, so these ids exist only for
	// in-page navigation and never feed the page-element inventory.

	// Links: every real hyperlink, for the generic link-led checks
	// (meaningful hypertext, new-tab warnings). aria-hidden links carry no
	// accessibility surface to inspect.
	function detectLinks(doc) {
		const matches = new Set();
		doc.querySelectorAll('a[href]').forEach(el => {
			if (isAriaHidden(el)) return;
			matches.add(el);
		});
		return matches;
	}

	const WALKER_ONLY_DETECTORS = {
		'links': detectLinks,
	};

	const DETECTORS = {
		'images': detectImages,
		'complex-images': detectComplexImages,
		'icons': detectIcons,
		'video': detectVideo,
		'audio': detectAudio,
		'forms': detectForms,
		'search': detectSearch,
		'tables': detectTables,
		'tooltips': detectTooltips,
		'carousels': detectCarousels,
		'animation': detectAnimation,
		'custom': detectCustom,
		'drag': detectDrag,
		'documents': detectDocuments,
	};

	// Every id the walker can enumerate: the inventory types plus the
	// walker-only kinds above. Scanner-internal — never exported to the
	// Workbench and never fed into the page-element inventory.
	const WALKER_TYPE_IDS = ELEMENT_TYPE_IDS.concat(Object.keys(WALKER_ONLY_DETECTORS));

	// Run every detector against a Document, returning only the types that
	// were actually found, in ELEMENT_TYPE_IDS order. Each detector is
	// wrapped individually so one bad selector or unexpected markup cannot
	// take the whole scan down.
	function detectPageElements(doc) {
		const results = [];
		ELEMENT_TYPE_IDS.forEach(type => {
			const detector = DETECTORS[type];
			if (!detector) return;
			try {
				const count = detector(doc).size;
				if (count > 0) results.push({ type, count });
			} catch (e) {
				// Swallow — a single detector failure must not abort the scan.
			}
		});
		return results;
	}

	/* The matched elements themselves, for the on-page element walker: the
	   same detector run as detectPageElements, so the walker's instances and
	   the inventory counts can never disagree. Detection is heuristic — the
	   list is what the Scanner FOUND, never a claim of completeness. Returns
	   an empty array for unknown types and on detector failure. */
	function detectPageElementInstances(doc, typeId) {
		const detector = DETECTORS[typeId] || WALKER_ONLY_DETECTORS[typeId];
		if (!detector) return [];
		try {
			return Array.from(detector(doc));
		} catch (e) {
			return [];
		}
	}

	return { ELEMENT_TYPE_IDS, WALKER_TYPE_IDS, detectPageElements, detectPageElementInstances };
}));
