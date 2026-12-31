/* Auditpad Scanner — automated 200% text scan logic (WCAG 1.4.4).
   Text-only zoom, as a browser's text zoom or minimum font size does it:
   every element's computed font size is doubled by one injected stylesheet
   at the page's own viewport, with no page zoom, so layout that cannot take
   larger text shows. The worker runs the page through the ordinary scan
   pipeline in that state under the fixed '200% text view' label, the way the
   320 px reflow scan does, and puts the page back afterwards.

   This module holds the page half and the pure judgement:
   - applyTextResize / removeTextResize: the stylesheet and the size markers
     it selects on, in the top document and every open shadow root;
   - textElements / collectTextBoxes: one read of every visible element that
     owns text – its text boxes, how much a clipping ancestor hides, and how
     far it sits outside what scrolling can reach;
   - diffTextResize: the 100% read against the 200% read, so only loss that
     resizing caused counts – newly clipped, newly overlapping, newly out of
     reach, or visible before and gone after;
   - manualCheckRuleFor: the scanner-text-resize pseudo-rule in the axe-rule
     shape shared/normalise.js reads, riding the needs-review pipeline. It is
     raised whether or not anything was found: a clean read is evidence the
     auditor confirms, never a pass.
   Its words come from the caller (the worker reads them from the copy
   catalogue). The DOM functions take (doc, win) so a browser smoke can
   drive them on a fixture. Loadable in the browser (global
   `ScannerTextResize`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./dom-identity.js'));
	} else {
		root.ScannerTextResize = factory(root.ScannerDomIdentity);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerDomIdentity) {
	'use strict';

	const isScannerOwn = ScannerDomIdentity.isScannerOwn;
	const selectorFor = ScannerDomIdentity.cssPathFor;

	// Fixed so cross-browser evidence for the same page merges, as the
	// reflow view's label is.
	const TEXT_RESIZE_LABEL = '200% text view';
	const SCALE = 2;

	// The id starts with the own-node prefix, so every detector skips it.
	const STYLE_ID = '__a11y-scanner-text-resize-style';
	const SIZE_ATTRIBUTE = 'data-a11y-scanner-text-size';

	// The clip tolerance the reflow scan and the text-spacing helper use.
	const EDGE_TOLERANCE_PX = 3;
	// Text boxes are the font's full ascent and descent, so lines set solid
	// touch by a few pixels at any size. Two boxes overlap only when the
	// shared height is at least this share of the smaller one.
	const OVERLAP_SHARE = 0.25;
	// A font size that grew by less than this was held by the page (an inline
	// !important size), so its element is counted as not compared.
	const GREW_FACTOR = 1.5;

	const WALK_CAP = 5000;
	const RECT_CAP = 12;
	const REVIEW_NODE_CAP = 20;
	const SNIPPET_CHARS = 40;

	const HTML_NS = 'http://www.w3.org/1999/xhtml';
	const SKIP_TAGS = new Set(['HEAD', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'TEXTAREA', 'OPTION', 'SELECT']);

	// Every element of a document and of each open shadow root inside it, in
	// tree order. A closed shadow root cannot be reached and is not walked.
	function eachElement(rootNode, visit) {
		const all = rootNode.querySelectorAll('*');
		for (let i = 0; i < all.length; i++) {
			const el = all[i];
			if (visit(el, rootNode) === false) return false;
			if (el.shadowRoot && eachElement(el.shadowRoot, visit) === false) return false;
		}
		return true;
	}

	function eachRoot(doc, visit) {
		visit(doc);
		eachElement(doc, el => { if (el.shadowRoot) visit(el.shadowRoot); });
	}

	function sizeKey(px) {
		return String(Math.round(px * 100) / 100);
	}

	// One rule per distinct starting size, selected by the marker the page
	// half writes. !important wins over the page's own sizes except an
	// inline !important one, which diffTextResize counts as not compared.
	function scaleCss(keys) {
		return Array.from(keys).sort((a, b) => Number(a) - Number(b))
			.map(key => `[${SIZE_ATTRIBUTE}="${key}"] { font-size: ${sizeKey(Number(key) * SCALE)}px !important; }`)
			.join('\n');
	}

	/* Mark every HTML element with its computed font size, then add the
	   stylesheet. All sizes are read before any marker is written, so the
	   page's style is computed once rather than after every write. SVG and
	   MathML keep their own sizes. A sheet left by an interrupted run is
	   taken off first. */
	function applyTextResize(doc, win) {
		removeTextResize(doc);
		const sized = [];
		const keys = new Set();
		eachElement(doc, el => {
			if (el.namespaceURI !== HTML_NS || isScannerOwn(el)) return;
			let px = NaN;
			try { px = parseFloat(win.getComputedStyle(el).fontSize); } catch (err) { /* unreadable – left alone */ }
			if (!(px > 0)) return;
			const key = sizeKey(px);
			sized.push([el, key]);
			keys.add(key);
		});
		sized.forEach(([el, key]) => el.setAttribute(SIZE_ATTRIBUTE, key));
		const css = scaleCss(keys);
		eachRoot(doc, rootNode => {
			const style = doc.createElement('style');
			style.id = STYLE_ID;
			style.textContent = css;
			(rootNode === doc ? doc.documentElement : rootNode).appendChild(style);
		});
		return { marked: sized.length };
	}

	function removeTextResize(doc) {
		eachRoot(doc, rootNode => {
			rootNode.querySelectorAll(`style#${STYLE_ID}`).forEach(style => style.remove());
			rootNode.querySelectorAll(`[${SIZE_ATTRIBUTE}]`).forEach(el => el.removeAttribute(SIZE_ATTRIBUTE));
		});
	}

	function ownText(el) {
		let text = '';
		for (let node = el.firstChild; node; node = node.nextSibling) {
			if (node.nodeType === 3) text += node.nodeValue;
		}
		return text.replace(/\s+/g, ' ').trim();
	}

	/* The visible elements that own text, in tree order, at most WALK_CAP.
	   Read once at 100% and measured again at 200%, so both reads describe
	   the same elements by index. */
	function textElements(doc) {
		const found = [];
		let capped = false;
		eachElement(doc, el => {
			if (el.namespaceURI !== HTML_NS || SKIP_TAGS.has(el.tagName) || isScannerOwn(el)) return true;
			if (!ownText(el)) return true;
			if (found.length >= WALK_CAP) { capped = true; return false; }
			found.push(el);
			return true;
		});
		return { elements: found, capped };
	}

	// The flat-tree parent: a slotted element's slot, else its parent, else
	// the host of the shadow root it sits in.
	function parentOf(el) {
		if (el.assignedSlot) return el.assignedSlot;
		if (el.parentElement) return el.parentElement;
		const rootNode = el.parentNode;
		return rootNode && rootNode.host ? rootNode.host : null;
	}

	const OPEN = Object.freeze({ left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity, fixed: false });

	/* Where content inside an element can be seen: the intersection of the
	   padding boxes of the ancestors that clip it (overflow hidden or clip),
	   following the containing-block chain, so an absolutely positioned
	   element escapes clippers between it and its positioned ancestor and a
	   fixed one escapes them all. The root and body are left to the
	   out-of-reach test, because their overflow belongs to the viewport. */
	function clipReader(doc, win) {
		const styles = new Map();
		const chains = new Map();
		const styleOf = el => {
			if (!styles.has(el)) {
				let style = null;
				try { style = win.getComputedStyle(el); } catch (err) { style = null; }
				styles.set(el, style);
			}
			return styles.get(el);
		};
		function inherited(el) {
			const style = styleOf(el);
			const position = style ? style.position : 'static';
			if (position === 'fixed') return Object.assign({}, OPEN, { fixed: true });
			let up = parentOf(el);
			if (position === 'absolute') {
				while (up && up !== doc.documentElement) {
					const upStyle = styleOf(up);
					if (upStyle && upStyle.position !== 'static') break;
					up = parentOf(up);
				}
			}
			return up ? chainOf(up) : OPEN;
		}
		function chainOf(el) {
			if (chains.has(el)) return chains.get(el);
			let chain = inherited(el);
			if (el !== doc.documentElement && el !== doc.body) {
				const style = styleOf(el);
				const clipsX = !!style && /(hidden|clip)/.test(style.overflowX);
				const clipsY = !!style && /(hidden|clip)/.test(style.overflowY);
				if (clipsX || clipsY) {
					const rect = el.getBoundingClientRect();
					const left = rect.left + (el.clientLeft || 0);
					const top = rect.top + (el.clientTop || 0);
					chain = {
						left: clipsX ? Math.max(chain.left, left) : chain.left,
						right: clipsX ? Math.min(chain.right, left + el.clientWidth) : chain.right,
						top: clipsY ? Math.max(chain.top, top) : chain.top,
						bottom: clipsY ? Math.min(chain.bottom, top + el.clientHeight) : chain.bottom,
						fixed: chain.fixed,
					};
				}
			}
			chains.set(el, chain);
			return chain;
		}
		return { chainOf, styleOf };
	}

	function round(n) {
		return Math.round(n * 10) / 10;
	}

	// How far a box runs past a limit, on the sides that limit it.
	function overhang(box, limit) {
		return Math.max(0,
			limit.left - box.left,
			box.right - limit.right,
			limit.top - box.top,
			box.bottom - limit.bottom);
	}

	/* One read of the elements' text as laid out now. Each box carries its
	   text rectangles (viewport pixels, capped, the rest merged into the
	   last), how many pixels a clipping ancestor hides, how many lie beyond
	   what scrolling can reach, its font size and the index of the nearest
	   measured ancestor. Visible means rendered with at least one non-empty
	   text rectangle. Also counts the frames and canvases whose text cannot
	   be read. Never throws: a failed read is an empty list. */
	function collectTextBoxes(doc, win, elements) {
		const list = Array.isArray(elements) ? elements : [];
		const boxes = [];
		const unreadable = { frames: 0, canvases: 0 };
		try {
			const reader = clipReader(doc, win);
			const viewport = { left: 0, top: 0, right: Number(win.innerWidth) || 0, bottom: Number(win.innerHeight) || 0 };
			const scrollX = Number(win.scrollX) || 0;
			const scrollY = Number(win.scrollY) || 0;
			// Horizontally the page reaches as far as it scrolls, unless the
			// root clips its overflow – then only the viewport is reachable.
			const rootClipsX = [doc.documentElement, doc.body].some(el => {
				const style = el && reader.styleOf(el);
				return !!style && /(hidden|clip)/.test(style.overflowX);
			});
			const reachRight = rootClipsX ? viewport.right : Infinity;
			const indexOf = new Map(list.map((el, i) => [el, i]));
			const range = doc.createRange();
			list.forEach((el, index) => {
				const box = { index, visible: false, detached: false, rects: [], clippedPx: 0, offCanvasPx: 0, fontSize: 0, parent: -1 };
				boxes.push(box);
				if (!el || !el.isConnected) { box.detached = true; return; }
				for (let up = parentOf(el); up; up = parentOf(up)) {
					if (indexOf.has(up)) { box.parent = indexOf.get(up); break; }
				}
				const style = reader.styleOf(el);
				if (!style || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return;
				box.fontSize = parseFloat(style.fontSize) || 0;
				const rects = [];
				for (let node = el.firstChild; node; node = node.nextSibling) {
					if (node.nodeType !== 3 || !node.nodeValue.trim()) continue;
					range.selectNodeContents(node);
					const lines = range.getClientRects();
					for (let r = 0; r < lines.length; r++) {
						if (lines[r].width > 0 && lines[r].height > 0) {
							rects.push({ left: lines[r].left, top: lines[r].top, right: lines[r].right, bottom: lines[r].bottom });
						}
					}
				}
				if (!rects.length) return;
				while (rects.length > RECT_CAP) {
					const extra = rects.pop();
					const last = rects[rects.length - 1];
					rects[rects.length - 1] = {
						left: Math.min(last.left, extra.left), top: Math.min(last.top, extra.top),
						right: Math.max(last.right, extra.right), bottom: Math.max(last.bottom, extra.bottom),
					};
				}
				const union = rects.reduce((u, r) => ({
					left: Math.min(u.left, r.left), top: Math.min(u.top, r.top),
					right: Math.max(u.right, r.right), bottom: Math.max(u.bottom, r.bottom),
				}));
				const chain = reader.chainOf(el);
				box.visible = true;
				box.rects = rects.map(r => ({ left: round(r.left), top: round(r.top), right: round(r.right), bottom: round(r.bottom) }));
				box.clippedPx = round(overhang(union, chain));
				// Fixed text stays in the viewport whatever the scroll; other
				// text is out of reach above or left of the page's origin, or
				// right of the viewport when the root clips.
				box.offCanvasPx = round(chain.fixed
					? overhang(union, viewport)
					: Math.max(0, -(union.left + scrollX), -(union.top + scrollY), union.right + scrollX - reachRight));
			});
			const visibleArea = el => {
				try {
					const rect = el.getBoundingClientRect();
					return rect.width > 0 && rect.height > 0;
				} catch (err) { return false; }
			};
			eachElement(doc, el => {
				if (isScannerOwn(el)) return;
				const tag = el.tagName;
				if ((tag === 'IFRAME' || tag === 'FRAME' || tag === 'OBJECT' || tag === 'EMBED') && visibleArea(el)) unreadable.frames += 1;
				else if (tag === 'CANVAS' && visibleArea(el)) unreadable.canvases += 1;
			});
		} catch (err) {
			return { boxes: [], unreadable };
		}
		return { boxes, unreadable };
	}

	function boxesOverlap(a, b) {
		for (let i = 0; i < a.length; i++) {
			for (let j = 0; j < b.length; j++) {
				const width = Math.min(a[i].right, b[j].right) - Math.max(a[i].left, b[j].left);
				if (width <= EDGE_TOLERANCE_PX) continue;
				const height = Math.min(a[i].bottom, b[j].bottom) - Math.max(a[i].top, b[j].top);
				const shorter = Math.min(a[i].bottom - a[i].top, b[j].bottom - b[j].top);
				if (height > Math.max(EDGE_TOLERANCE_PX, OVERLAP_SHARE * shorter)) return true;
			}
		}
		return false;
	}

	function related(boxes, i, j) {
		for (let up = boxes[j].parent; up >= 0; up = boxes[up].parent) if (up === i) return true;
		for (let up = boxes[i].parent; up >= 0; up = boxes[up].parent) if (up === j) return true;
		return false;
	}

	function top(box) {
		return box.rects.reduce((t, r) => Math.min(t, r.top), Infinity);
	}

	function bottom(box) {
		return box.rects.reduce((b, r) => Math.max(b, r.bottom), -Infinity);
	}

	/* Pure diff of the 100% read against the 200% read of the same elements.
	   An element counts only where it was visible at 100% and its font grew;
	   a loss counts only where it was not already there at 100%. Returns
	   one issue per element, in tree order, each naming every loss found on
	   it, plus the counts of what could not be measured. The `describe`
	   argument maps an index to { target, html, text } – the page half
	   supplies it from the live elements. */
	function diffTextResize(before, after, describe) {
		const was = (before && Array.isArray(before.boxes)) ? before.boxes : [];
		const now = (after && Array.isArray(after.boxes)) ? after.boxes : [];
		const describeAt = typeof describe === 'function' ? describe : () => ({ target: '', html: '', text: '' });
		const issues = new Map();
		const issueAt = index => {
			if (!issues.has(index)) issues.set(index, { index, clippedPx: 0, offCanvasPx: 0, vanished: false, overlaps: [] });
			return issues.get(index);
		};
		let measured = 0;
		let uncompared = 0;
		const compared = [];
		was.forEach((b, i) => {
			const a = now[i];
			if (!b || !b.visible || !a) return;
			// An element the page replaced while the text grew cannot be
			// compared with itself.
			if (a.detached) {
				uncompared += 1;
				return;
			}
			if (!a.visible) {
				issueAt(i).vanished = true;
				measured += 1;
				return;
			}
			if (!(a.fontSize >= b.fontSize * GREW_FACTOR)) {
				uncompared += 1;
				return;
			}
			measured += 1;
			compared.push(i);
			if (a.clippedPx > EDGE_TOLERANCE_PX && b.clippedPx <= EDGE_TOLERANCE_PX) issueAt(i).clippedPx = a.clippedPx;
			if (a.offCanvasPx > EDGE_TOLERANCE_PX && b.offCanvasPx <= EDGE_TOLERANCE_PX) issueAt(i).offCanvasPx = a.offCanvasPx;
		});
		// Sweep in order of the 200% top edge: a pair is compared only while
		// the next box starts above the current one's bottom.
		const order = compared.slice().sort((i, j) => top(now[i]) - top(now[j]));
		for (let x = 0; x < order.length; x++) {
			const i = order[x];
			const end = bottom(now[i]);
			for (let y = x + 1; y < order.length && top(now[order[y]]) < end; y++) {
				const j = order[y];
				if (related(now, i, j)) continue;
				if (!boxesOverlap(now[i].rects, now[j].rects) || boxesOverlap(was[i].rects, was[j].rects)) continue;
				issueAt(i).overlaps.push(j);
				issueAt(j).overlaps.push(i);
			}
		}
		const list = Array.from(issues.values()).sort((p, q) => p.index - q.index).map(issue => {
			const own = describeAt(issue.index) || {};
			const partner = issue.overlaps.length ? (describeAt(Math.min.apply(null, issue.overlaps)) || {}) : null;
			return {
				target: String(own.target || ''),
				html: String(own.html || ''),
				clippedPx: Math.round(issue.clippedPx),
				offCanvasPx: Math.round(issue.offCanvasPx),
				vanished: issue.vanished,
				overlapText: partner ? String(partner.text || '') : '',
			};
		});
		return {
			measured,
			issues: list,
			unmeasured: {
				frames: (before && before.unreadable && before.unreadable.frames) || 0,
				canvases: (before && before.unreadable && before.unreadable.canvases) || 0,
				uncompared,
				capped: !!(before && before.capped),
			},
		};
	}

	// What the page half hands diffTextResize for one element.
	function describeElement(el) {
		if (!el) return { target: '', html: '', text: '' };
		// An element in a shadow tree is pointed at through its outermost
		// host, the nearest thing document.querySelector can find for the
		// screenshot.
		let anchor = el;
		while (anchor.getRootNode && anchor.getRootNode() !== anchor.ownerDocument && anchor.getRootNode().host) {
			anchor = anchor.getRootNode().host;
		}
		const text = ownText(el);
		return {
			target: selectorFor(anchor),
			html: String(el.outerHTML || '').slice(0, 200),
			text: text.length > SNIPPET_CHARS ? `${text.slice(0, SNIPPET_CHARS - 1)}…` : text,
		};
	}

	/* The diff as a pseudo-rule. `words` supplies every sentence:
	   issue(issue) for an element's losses, none() for the page-level node of
	   a clean read, lost(count, capped) or clean() for the rule's help, and
	   unmeasured(counts) for what could not be measured ('' when nothing).
	   Null only when there is no diff at all. */
	function manualCheckRuleFor(diff, words) {
		if (!diff || !words) return null;
		const issues = Array.isArray(diff.issues) ? diff.issues : [];
		const nodes = issues.slice(0, REVIEW_NODE_CAP).map(issue => ({
			target: [issue.target || 'html'],
			html: issue.html || '',
			failureSummary: words.issue(issue),
		}));
		if (!nodes.length) nodes.push({ target: ['html'], html: '', failureSummary: words.none() });
		const lead = issues.length ? words.lost(issues.length, issues.length > REVIEW_NODE_CAP) : words.clean();
		const tail = words.unmeasured(diff.unmeasured || {});
		return {
			id: 'scanner-text-resize',
			tags: ['wcag2aa', 'wcag144'],
			help: tail ? `${lead} ${tail}` : lead,
			helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html',
			impact: null,
			nodes,
		};
	}

	return {
		TEXT_RESIZE_LABEL,
		SCALE,
		STYLE_ID,
		SIZE_ATTRIBUTE,
		EDGE_TOLERANCE_PX,
		REVIEW_NODE_CAP,
		WALK_CAP,
		scaleCss,
		applyTextResize,
		removeTextResize,
		textElements,
		collectTextBoxes,
		diffTextResize,
		describeElement,
		manualCheckRuleFor,
	};
}));
