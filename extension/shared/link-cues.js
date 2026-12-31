/* Auditpad Scanner — link readings (WCAG 1.4.1, links that open a new tab).
   Two readings of the links on a page:

   - How each link in running text stands out from the words around it.
     judgeLinkCue compares the link's computed style with the surrounding
     text's: an underline, a border beneath, a background, a heavier weight,
     italics or a shadow is a cue that is not colour. A link with none of
     these is told apart by colour alone, and its colour's contrast with the
     text colour around it is measured: under 3:1 the colour difference is
     too faint for many people to see. Hover and focus styles cannot be read
     without moving the pointer or focus, so they are left to the auditor.
   - Which links open a new tab or window (a target other than the same
     frame, or window.open in an onclick attribute) and whether each says so
     in its name, its visible text or its description.

   The readings are evidence for the auditor: they never answer a check and
   are never saved. The page half takes the document, the window and the
   accessible name function of the helpers, so a browser smoke can drive it
   on a fixture. Loadable in the browser (global `ScannerLinkCues`) and in
   Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./contrast.js'), require('./dom-identity.js'));
	} else {
		root.ScannerLinkCues = factory(root.ScannerContrast, root.ScannerDomIdentity);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerContrast, ScannerDomIdentity) {
	'use strict';

	// WCAG's G183: a link told apart by colour alone needs 3:1 against the
	// text around it.
	const MIN_LINK_CONTRAST = 3;
	// A weight this much heavier or lighter reads as bold or light.
	const WEIGHT_STEP = 300;
	const ROW_CAP = 100;
	const LINK_WALK_CAP = 2000;
	const TEXT_MAX = 120;

	function colour(value) {
		return ScannerContrast.parseColorWithAlpha(value);
	}

	function visibleColour(value) {
		const parsed = colour(value);
		return !!parsed && parsed.a > 0;
	}

	function lines(value) {
		return String(value || '').toLowerCase();
	}

	function underlines(style) {
		return lines(style.textDecorationLine).includes('underline') && (!style.textDecorationColor || visibleColour(style.textDecorationColor));
	}

	function bordered(style) {
		const kind = lines(style.borderBottomStyle);
		return !!kind && kind !== 'none' && kind !== 'hidden' && parseFloat(style.borderBottomWidth) > 0
			&& (!style.borderBottomColor || visibleColour(style.borderBottomColor));
	}

	function weightOf(style) {
		const value = lines(style.fontWeight);
		if (value === 'bold') return 700;
		if (value === 'normal' || !value) return 400;
		return Number(value) || 400;
	}

	function italic(style) {
		const value = lines(style.fontStyle);
		return value.includes('italic') || value.includes('oblique');
	}

	function ratioBetween(a, b) {
		const first = ScannerContrast.parseCssColor(a);
		const second = ScannerContrast.parseCssColor(b);
		if (!first || !second) return null;
		return ScannerContrast.contrastRatio(first, second);
	}

	// A drawn background stands out where it differs enough from the
	// background behind the text; an image or gradient cannot be measured
	// and is taken as a cue.
	function backgroundCue(link, around) {
		if (link.backgroundImage && lines(link.backgroundImage) !== 'none') return true;
		if (!visibleColour(link.backgroundColor)) return false;
		const ratio = ratioBetween(link.backgroundColor, around.backgroundColor || 'rgb(255, 255, 255)');
		return ratio !== null && ratio >= MIN_LINK_CONTRAST;
	}

	/* judgeLinkCue(link, around) -> { cues, underlined, ratio, verdict }
	   `link` and `around` are computed style values: color,
	   textDecorationLine, textDecorationColor, borderBottomStyle,
	   borderBottomWidth, borderBottomColor, fontWeight, fontStyle and
	   boxShadow, with backgroundColor and backgroundImage on the link and
	   the background behind the text as `around.backgroundColor`.
	   `link.innerUnderline` is true where an element inside the link draws an
	   underline or a border beneath. `cues` lists what other than colour sets
	   the link apart: 'underline', 'border', 'background', 'weight',
	   'italic', 'shadow'. `ratio` is the contrast between the two text
	   colours, null where either cannot be read. `verdict` is 'cue' (another
	   cue), 'low' (colour alone, under 3:1), 'contrast' (colour alone, 3:1
	   or more) or 'unmeasured' (colour alone, colours unreadable). */
	function judgeLinkCue(link, around) {
		const l = link || {};
		const a = around || {};
		const cues = [];
		if ((underlines(l) || l.innerUnderline) && !underlines(a)) cues.push('underline');
		if (bordered(l) && !bordered(a)) cues.push('border');
		if (backgroundCue(l, a)) cues.push('background');
		if (Math.abs(weightOf(l) - weightOf(a)) >= WEIGHT_STEP) cues.push('weight');
		if (italic(l) !== italic(a)) cues.push('italic');
		if (l.boxShadow && lines(l.boxShadow) !== 'none' && lines(l.boxShadow) !== lines(a.boxShadow || 'none')) cues.push('shadow');
		const ratio = ratioBetween(l.color, a.color);
		let verdict = 'cue';
		if (!cues.length) {
			if (ratio === null) verdict = 'unmeasured';
			else verdict = ratio < MIN_LINK_CONTRAST ? 'low' : 'contrast';
		}
		return { cues, underlined: cues.includes('underline') || cues.includes('border'), ratio, verdict };
	}

	function formatLinkRatio(ratio) {
		return ScannerContrast.formatRatio(ratio);
	}

	// Words that say a link opens a new tab or window, in the twelve
	// languages the language reading knows.
	const NEW_WINDOW_WORDS = new RegExp([
		'\\b(?:new|separate|another)\\s+(?:browser\\s+)?(?:tab|window)',
		'\\bopens?\\s+(?:in\\s+)?(?:a\\s+)?new\\b',
		'nouvel(?:le)?\\s+(?:fenêtre|onglet)',
		'neue[mnrs]?\\s+(?:fenster|tab)',
		'nueva\\s+(?:ventana|pestaña)',
		'nuova\\s+(?:finestra|scheda)',
		'nieuwe?\\s+(?:venster|tabblad)',
		'nova\\s+(?:janela|aba|guia)',
		'ny(?:tt|t)?\\s+(?:fönster|flik|vindue|vindu|fane)',
		'(?:ffenestr|tab)\\s+newydd',
		'now(?:ym|ej|e|a)\\s+(?:oknie|okno|karcie|karta)',
	].join('|'), 'i');

	function warnsOfNewWindow(text) {
		return NEW_WINDOW_WORDS.test(String(text || ''));
	}

	/* newWindowWarning({ name, visibleText, description }) -> where the
	   warning sits: 'name' (the accessible name), 'visible' (the text on
	   screen only), 'description' (aria-describedby or title only) or ''
	   (nowhere). */
	function newWindowWarning(facts) {
		const f = facts || {};
		if (warnsOfNewWindow(f.name)) return 'name';
		if (warnsOfNewWindow(f.visibleText)) return 'visible';
		if (warnsOfNewWindow(f.description)) return 'description';
		return '';
	}

	// ---- The readings the checks propose from ----

	const STYLE_FLAGS = Object.freeze(['low', 'unmeasured', 'contrast', 'notUnderlined']);

	/* linkStylesReading(styles) -> {
	     groups: [{ flag, rows }], underlined: [row], examined, total, truncated,
	     colourOnly, lowCount, notUnderlinedCount
	   }
	   Groups the running-text links collectLinkReading judged, in
	   STYLE_FLAGS order: colour alone under 3:1, colour alone with colours
	   that could not be read, colour alone at 3:1 or more, and links set
	   apart some other way than an underline. `underlined` holds the rest. */
	function linkStylesReading(styles) {
		const s = styles || {};
		const rows = (Array.isArray(s.rows) ? s.rows : []).slice(0, ROW_CAP);
		const flagOf = row => (row.verdict === 'cue' ? (row.underlined ? '' : 'notUnderlined') : row.verdict);
		const groups = STYLE_FLAGS.map(flag => ({ flag, rows: rows.filter(row => flagOf(row) === flag) }))
			.filter(group => group.rows.length);
		const total = Math.max(Number(s.total) || 0, rows.length);
		return {
			groups,
			underlined: rows.filter(row => !flagOf(row)),
			examined: total,
			total,
			truncated: total > rows.length,
			colourOnly: rows.filter(row => row.verdict !== 'cue').length,
			lowCount: rows.filter(row => row.verdict === 'low').length,
			notUnderlinedCount: rows.filter(row => !row.underlined).length,
		};
	}

	/* newWindowReading(newWindow) -> { unwarned, warned, total, truncated, proposed }
	   The answer proposed for "does any link open a new tab without saying
	   so" is 'yes' while any such link says nothing; otherwise nothing,
	   since a script can open a tab from a link no attribute marks. */
	function newWindowReading(newWindow) {
		const n = newWindow || {};
		const rows = (Array.isArray(n.rows) ? n.rows : []).slice(0, ROW_CAP);
		const unwarned = rows.filter(row => !row.warning);
		const total = Math.max(Number(n.total) || 0, rows.length);
		return {
			unwarned,
			warned: rows.filter(row => row.warning),
			total,
			truncated: total > rows.length,
			proposed: unwarned.length ? 'yes' : null,
		};
	}

	// ---- The page half ----

	const STYLE_PROPERTIES = ['color', 'textDecorationLine', 'textDecorationColor', 'borderBottomStyle', 'borderBottomWidth',
		'borderBottomColor', 'fontWeight', 'fontStyle', 'boxShadow', 'backgroundColor', 'backgroundImage'];
	// Where running text sits. A link in a menu, toolbar or tab list is a
	// control among controls, not a link in a sentence.
	const BLOCK_SELECTOR = 'p, li, dd, dt, td, th, blockquote, figcaption, caption, label, legend, div, section, article';
	const NOT_RUNNING_TEXT = 'nav, [role="navigation"], [role="menu"], [role="menubar"], [role="toolbar"], [role="tablist"], button, [role="button"]';
	const LINK_SELECTOR = 'a[href], area[href]';
	const SAME_FRAME_TARGETS = new Set(['', '_self', '_parent', '_top']);

	// Words outside the block's links that make it running text, as in
	// "Read our <a>privacy notice</a>".
	const RUNNING_TEXT_WORDS = 2;

	function cut(value) {
		const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
		return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX).trimEnd()}…` : text;
	}

	function wordCount(text) {
		return String(text || '').split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
	}

	function shown(el) {
		if (!el.getClientRects || !el.getClientRects().length) return false;
		return typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true });
	}

	function styleFacts(win, el) {
		const style = win.getComputedStyle(el);
		const facts = {};
		STYLE_PROPERTIES.forEach(property => { facts[property] = style[property] || ''; });
		return facts;
	}

	// The words of a block outside its links.
	function textOutsideLinks(block) {
		let text = '';
		const walk = node => {
			node.childNodes.forEach(child => {
				if (child.nodeType === 3) text += child.nodeValue;
				else if (child.nodeType === 1 && !child.matches('a[href], script, style, noscript, template')) {
					text += ' ';
					walk(child);
				}
			});
		};
		walk(block);
		return text.replace(/\s+/g, ' ').trim();
	}

	// The nearest element, between the link and its block, that holds words
	// of its own: the text the link sits among.
	function surroundingText(link, block) {
		let el = link.parentElement;
		while (el && el !== block) {
			if (Array.from(el.childNodes).some(child => child.nodeType === 3 && child.nodeValue.trim())) return el;
			el = el.parentElement;
		}
		return block;
	}

	// The colour behind an element: its own or its nearest ancestor's
	// painted background, and white where nothing paints one.
	function backgroundBehind(win, el) {
		let node = el;
		while (node && node.nodeType === 1) {
			const value = win.getComputedStyle(node).backgroundColor;
			const parsed = colour(value);
			if (parsed && parsed.a > 0) return value;
			node = node.parentElement;
		}
		return 'rgb(255, 255, 255)';
	}

	function innerUnderline(win, link) {
		return Array.from(link.querySelectorAll('*')).slice(0, 6).some(el => {
			const style = win.getComputedStyle(el);
			return underlines(style) || bordered(style);
		});
	}

	function idRefText(doc, el, attribute) {
		// An id names an element in the same document or shadow root only.
		const root = el.getRootNode ? el.getRootNode() : null;
		const scope = root && root.getElementById ? root : doc;
		return String(el.getAttribute(attribute) || '').split(/\s+/).filter(Boolean)
			.map(id => scope.getElementById(id)).filter(Boolean)
			.map(node => node.textContent).join(' ');
	}

	function opensNewWindow(doc, link) {
		const target = String(link.getAttribute('target') || '').trim().toLowerCase();
		if (!SAME_FRAME_TARGETS.has(target)) {
			if (target === '_blank') return 'target';
			// A named target opens a new window unless a frame of that name exists.
			const frames = Array.from(doc.querySelectorAll('iframe[name], frame[name]'));
			if (!frames.some(frame => String(frame.getAttribute('name')).toLowerCase() === target)) return 'target';
		}
		return /\bopen\s*\(/.test(String(link.getAttribute('onclick') || '')) ? 'script' : '';
	}

	/* collectLinkReading(doc, win, nameOf, pathOf) -> {
	     ok,
	     styles: { rows: [{ selector, name, cues, underlined, ratio, verdict, colours }], total },
	     newWindow: { rows: [{ selector, name, opens, warning }], total }
	   }
	   `styles` holds every shown link in running text: a block with words of
	   its own outside its links, not in a menu. `newWindow` holds every shown
	   link that opens a new tab or window. Both are in document order,
	   capped at ROW_CAP with `total` the true count. `pathOf(link)` writes
	   each row's selector, a CSS path when it is left out. Read only: nothing
	   is hovered, focused or followed. */
	function collectLinkReading(doc, win, nameOf, pathOf) {
		const pathFor = typeof pathOf === 'function' ? pathOf : ScannerDomIdentity.cssPathFor;
		const name = el => cut((typeof nameOf === 'function' && nameOf(el)) || el.getAttribute('aria-label') || el.textContent || el.getAttribute('alt'));
		const styles = { rows: [], total: 0 };
		const newWindow = { rows: [], total: 0 };
		let walked = 0;
		for (const link of doc.querySelectorAll(LINK_SELECTOR)) {
			if (walked >= LINK_WALK_CAP) break;
			walked += 1;
			if (ScannerDomIdentity.isScannerOwn(link)) continue;
			const isArea = link.tagName.toLowerCase() === 'area';
			if (!isArea && !shown(link)) continue;

			const opens = opensNewWindow(doc, link);
			if (opens) {
				newWindow.total += 1;
				if (newWindow.rows.length < ROW_CAP) {
					const linkName = name(link);
					const description = [idRefText(doc, link, 'aria-describedby'), link.getAttribute('title') || ''].join(' ');
					newWindow.rows.push({
						selector: pathFor(link),
						name: linkName,
						opens,
						warning: newWindowWarning({ name: linkName, visibleText: link.innerText, description }),
					});
				}
			}

			if (isArea || link.closest(NOT_RUNNING_TEXT)) continue;
			const block = link.parentElement && link.parentElement.closest(BLOCK_SELECTOR);
			if (!block || wordCount(textOutsideLinks(block)) < RUNNING_TEXT_WORDS) continue;
			styles.total += 1;
			if (styles.rows.length >= ROW_CAP) continue;
			const around = surroundingText(link, block);
			const linkFacts = Object.assign(styleFacts(win, link), { innerUnderline: innerUnderline(win, link) });
			const aroundFacts = Object.assign(styleFacts(win, around), { backgroundColor: backgroundBehind(win, around) });
			const judged = judgeLinkCue(linkFacts, aroundFacts);
			styles.rows.push({
				selector: pathFor(link),
				name: name(link),
				cues: judged.cues,
				underlined: judged.underlined,
				ratio: judged.ratio,
				verdict: judged.verdict,
				colours: { link: linkFacts.color, text: aroundFacts.color },
			});
		}
		return { ok: true, styles, newWindow };
	}

	return {
		MIN_LINK_CONTRAST,
		STYLE_FLAGS,
		ROW_CAP,
		judgeLinkCue,
		formatLinkRatio,
		warnsOfNewWindow,
		newWindowWarning,
		linkStylesReading,
		newWindowReading,
		collectLinkReading,
	};
}));
