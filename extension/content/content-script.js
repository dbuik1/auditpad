/* Auditpad Scanner — content script.
   Injected on demand (never at page load). Runs axe-core in the page,
   detects page elements for the inventory, and draws the capture overlay:
   a highlight box around the offending element plus a Scanner-rendered
   annotation card showing the error description and a compact tag strip.
   The service worker owns orchestration and screenshot capture; this file
   stays dumb — it only acts on messages and reports geometry back. */
(function () {
	'use strict';

	if (window.__a11yScannerContentLoaded) return;
	window.__a11yScannerContentLoaded = true;

	const OVERLAY_ID = '__a11y-scanner-overlay';
	const Z_INDEX = '2147483646';

	function removeOverlay() {
		dropStaged();
		const existing = document.getElementById(OVERLAY_ID);
		if (existing) existing.remove();
	}

	// The separator shared/normalise.js puts between the steps of a target
	// inside open shadow roots.
	const SHADOW_STEP_SEPARATOR = ' >>> ';

	/* Resolve a recorded target: a plain selector, a ' >>> '-joined chain
	   of selectors through open shadow roots, or the engine's own nested
	   array of such steps. Each step after the first is looked up inside
	   the previous match's open shadow root. */
	function findElement(selector) {
		if (!selector) return null;
		let steps;
		if (Array.isArray(selector)) {
			steps = selector.length === 1 && Array.isArray(selector[0]) ? selector[0] : selector;
		} else {
			steps = String(selector).split(SHADOW_STEP_SEPARATOR);
		}
		steps = steps.map(step => String(step == null ? '' : step).trim()).filter(Boolean);
		let scope = document;
		let found = null;
		for (let i = 0; i < steps.length; i += 1) {
			if (!scope) return null;
			try {
				found = scope.querySelector(steps[i]);
			} catch (err) {
				return null;
			}
			if (!found) return null;
			scope = found.shadowRoot || null;
		}
		return found;
	}

	function styleBlock(el, styles) {
		Object.keys(styles).forEach(key => el.style.setProperty(key, styles[key], 'important'));
	}

	/* The look every mark and card takes: the auditor's annotation settings
	   resolved by ScannerPalette.annotationStyle. Content scripts cannot
	   read storage, so the worker sends the settings with every capture and
	   whenever they change; until then the defaults draw. */
	let annotationLook = ScannerPalette.annotationStyle(null);
	let annotationSettings = null;

	function takeAnnotationSettings(settings) {
		if (settings && typeof settings === 'object') {
			annotationSettings = settings;
			annotationLook = ScannerPalette.annotationStyle(settings);
		}
		return annotationLook;
	}

	function lookFor(payload) {
		return payload && payload.annotation ? takeAnnotationSettings(payload.annotation) : annotationLook;
	}

	// A fresh script asks once for the stored style. Nothing waits on the
	// answer: a capture brings the settings with it anyway.
	try {
		Promise.resolve(chrome.runtime.sendMessage({ type: 'scanner:annotation-style-get' })).then(reply => {
			if (!reply || !reply.annotation) return;
			takeAnnotationSettings(reply.annotation);
			restyleStaged();
		}).catch(() => { /* worker unavailable – the defaults draw */ });
	} catch (err) { /* extension reloading */ }

	// The card is rendered entirely with inline styles so page CSS cannot
	// restyle it; it must stay legible in the captured screenshot on any site.
	// content/helpers.js draws the pinned card through the same builder.
	function buildAnnotationCard(payload, options) {
		const card = ScannerHelpers.annotationCardNode(document, payload, lookFor(payload), 'overlay', options);
		if (card) card.style.setProperty('z-index', Z_INDEX, 'important');
		return card;
	}

	/* The box the highlight is drawn around. A full-width block whose text
	   fills only part of it (a paragraph, a heading) is narrowed to its
	   content plus a small pad, so the crop stays readable at panel width
	   instead of spanning the whole viewport. Elements whose content fills
	   most of their box, and replaced elements with no content box, keep
	   their own box. */
	const HIGHLIGHT_CONTENT_SHARE = 0.6;
	const HIGHLIGHT_CONTENT_PAD_PX = 4;
	function highlightRectOf(target) {
		const box = target.getBoundingClientRect();
		const own = { left: box.left, top: box.top, width: box.width, height: box.height };
		if (!target.firstChild || typeof document.createRange !== 'function') return own;
		let content = null;
		try {
			const range = document.createRange();
			range.selectNodeContents(target);
			content = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
		} catch (err) { content = null; }
		if (!content || content.width < 2 || content.height < 2) return own;
		if (content.width >= box.width * HIGHLIGHT_CONTENT_SHARE) return own;
		const left = Math.max(box.left, content.left - HIGHLIGHT_CONTENT_PAD_PX);
		const right = Math.min(box.left + box.width, content.left + content.width + HIGHLIGHT_CONTENT_PAD_PX);
		if (right - left < 2) return own;
		return { left, top: box.top, width: right - left, height: box.height };
	}

	function overlayContainer() {
		const container = document.createElement('div');
		container.id = OVERLAY_ID;
		container.setAttribute('aria-hidden', 'true');
		styleBlock(container, {
			'position': 'absolute',
			'top': '0',
			'left': '0',
			'width': '0',
			'height': '0',
			'z-index': Z_INDEX,
			'pointer-events': 'none',
			'forced-color-adjust': 'none',
		});
		return container;
	}

	/* Place the box around `rect` (viewport coordinates) and the card beside
	   it. A detailed card that would have to cover the element is swapped
	   for the compact one. */
	function layoutOverlay(drawn, rect, payload) {
		const look = drawn.look;
		const docX = rect.left + window.scrollX;
		const docY = rect.top + window.scrollY;
		styleBlock(drawn.box, ScannerHelpers.annotationBoxStyles(look, { x: docX, y: docY, width: rect.width, height: rect.height },
			{ container: !!drawn.badge }));
		drawn.box.style.setProperty('z-index', Z_INDEX, 'important');
		if (drawn.badge) {
			const size = drawn.badge.getBoundingClientRect();
			const left = Math.max(0, Math.min(rect.left, window.innerWidth - size.width));
			const top = rect.top >= size.height + 6 ? rect.top - size.height - 6
				: Math.max(0, Math.min(rect.top, window.innerHeight - size.height));
			styleBlock(drawn.badge, { 'left': `${left - rect.left}px`, 'top': `${top - rect.top}px` });
		}
		if (!drawn.card) return;
		const reach = ScannerHelpers.annotationBoxReach(look);
		const element = { x: docX - reach, y: docY - reach, width: rect.width + reach * 2, height: rect.height + reach * 2 };
		const viewport = { x: window.scrollX, y: window.scrollY, width: document.documentElement.clientWidth, height: window.innerHeight };
		const place = card => {
			// A narrow viewport must not push the card past its right edge.
			const availableWidth = Math.max(220, document.documentElement.clientWidth - 20);
			if (availableWidth < 400) styleBlock(card, { 'max-width': `${availableWidth}px` });
			const size = card.getBoundingClientRect();
			return ScannerHelpers.placeAnnotationCard(
				look.card.position === 'auto' ? { x: docX, y: docY, width: rect.width, height: rect.height } : element,
				{ width: size.width, height: size.height }, viewport, look.card.position);
		};
		let spot = place(drawn.card);
		if (spot.covers && look.card.detail === 'detailed' && !drawn.compact) {
			const compact = buildAnnotationCard(payload, { compact: true });
			if (compact) {
				// The compact card stays even where it still covers, because it
				// hides less of the element than the detailed one.
				drawn.card.replaceWith(compact);
				drawn.card = compact;
				drawn.compact = true;
				spot = place(compact);
			}
		}
		styleBlock(drawn.card, { 'left': `${spot.left}px`, 'top': `${spot.top}px` });
	}

	function drawOverlay(rect, payload, containerLabel) {
		removeOverlay();
		const container = overlayContainer();
		const look = lookFor(payload);
		const box = document.createElement('div');
		let badge = null;
		if (containerLabel) {
			badge = document.createElement('span');
			badge.textContent = containerLabel;
			styleBlock(badge, {
				'position': 'absolute',
				'max-width': '100vw', 'box-sizing': 'border-box',
				'background': ScannerPalette.badgeBg, 'color': ScannerPalette.badgeText,
				'padding': '2px 6px', 'font': '600 16px/1.5 system-ui', 'width': 'max-content',
				'letter-spacing': 'normal', 'word-spacing': 'normal', 'text-transform': 'none', 'text-indent': '0',
				'forced-color-adjust': 'none', 'pointer-events': 'none',
			});
			box.appendChild(badge);
		}
		container.appendChild(box);

		let card = null;
		if (payload && payload.description) {
			card = buildAnnotationCard(payload);
			if (card) container.appendChild(card);
		}
		document.documentElement.appendChild(container);
		const drawn = { container, box, badge, card, look, compact: false };
		layoutOverlay(drawn, rect, payload);
		return drawn;
	}

	/* The box's reach past its own border box: the glow and the dark band
	   are drawn outside it, and the crop must hold them. */
	function drawnRect(drawn) {
		const reach = ScannerHelpers.annotationBoxReach(drawn.look) - drawn.look.thickness;
		const r = viewportRectOf(drawn.box);
		let rect = { x: r.x - reach, y: r.y - reach, width: r.width + reach * 2, height: r.height + reach * 2 };
		if (drawn.card) rect = unionRects(rect, viewportRectOf(drawn.card));
		return rect;
	}

	/* ---- The staged overlay ----
	   With manual capture on, the capture button leaves the box and card an
	   automatic screenshot would hold on the page until something takes them
	   off. They follow the element through scrolling, resizing and layout
	   shifts and go when it leaves the page. They take no focus, no pointer
	   and no keys: the page under test stays exactly as it was to use. */
	let staged = null;

	function dropStaged() {
		if (!staged) return;
		staged.anchors.clear();
		if (staged.watchdog) clearTimeout(staged.watchdog);
		staged = null;
	}

	function stageOverlay(drawn, target, payload, label) {
		dropStaged();
		const anchors = ScannerHelpers.createOverlayAnchors(window, {
			rectOf: el => (el.isConnected ? visibleRect(el, false) : null),
			isOwn: window.ScannerDomIdentity.isScannerOwn,
		});
		staged = { drawn, target, payload, label: label || null, anchors, concealed: 0, watchdog: 0 };
		anchors.add(target, [drawn.container], rect => {
			if (!staged || staged.drawn !== drawn) return;
			if (!target.isConnected) { removeOverlay(); return; }
			if (rect) layoutOverlay(drawn, rect, payload);
		});
	}

	/* Pixel reads take the staged overlay out of the picture and put it back
	   afterwards. The watchdog brings it back if the matching reveal never
	   arrives. */
	function concealStaged(ms) {
		if (!staged) return;
		staged.concealed += 1;
		staged.drawn.container.style.setProperty('opacity', '0', 'important');
		if (staged.watchdog) clearTimeout(staged.watchdog);
		staged.watchdog = setTimeout(() => { if (staged) { staged.concealed = 1; revealStaged(); } }, ms || 15000);
	}

	function revealStaged() {
		if (!staged || !staged.concealed) return;
		staged.concealed -= 1;
		if (staged.concealed) return;
		if (staged.watchdog) clearTimeout(staged.watchdog);
		staged.watchdog = 0;
		staged.drawn.container.style.removeProperty('opacity');
	}

	/* Redraw the staged overlay in a changed look, in place. */
	function restyleStaged() {
		if (!staged || !staged.target.isConnected) return;
		const { target, payload, label } = staged;
		const concealed = staged.concealed;
		const rect = visibleRect(target, false);
		if (!rect) return;
		const next = Object.assign({}, payload, { annotation: null });
		// The chips follow the card settings as the colours do.
		const sources = payload.chipSources;
		if (sources && Array.isArray(sources.sourced)) {
			next.tags = ScannerPalette.annotationChipTexts(sources.sourced, annotationSettings, sources.extras);
		}
		const drawn = drawOverlay(rect, next, label);
		stageOverlay(drawn, target, next, label);
		if (concealed) {
			concealStaged();
			staged.concealed = concealed;
		}
	}

	function viewportRectOf(el) {
		const r = el.getBoundingClientRect();
		return { x: r.left, y: r.top, width: r.width, height: r.height };
	}

	function unionRects(a, b) {
		if (!b) return a;
		const x1 = Math.min(a.x, b.x);
		const y1 = Math.min(a.y, b.y);
		const x2 = Math.max(a.x + a.width, b.x + b.width);
		const y2 = Math.max(a.y + a.height, b.y + b.height);
		return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
	}

	function waitForPaint() {
		return new Promise(resolve => {
			requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 180)));
		});
	}

	function hasVisibleBox(el) {
		if (!el.getBoundingClientRect) return false;
		const r = el.getBoundingClientRect();
		return r.width >= 2 && r.height >= 2;
	}

	function captureTarget(payload) {
		let path = payload.path;
		if (!Array.isArray(path) || !path.length) {
			const selector = String(payload.selector || '');
			const inner = payload.frame && selector.startsWith(payload.frame + ' ') ? selector.slice(payload.frame.length).trim() : selector;
			path = payload.frame ? [payload.frame, inner] : [inner];
		}
		const result = {};
		try { result.target = elementForTarget(path, result); } catch (err) { result.target = null; }
		return result;
	}

	function parentBox(node) {
		return node.parentElement || node.getRootNode().host || node.ownerDocument.defaultView?.frameElement;
	}

	function pageLevel(node) {
		return node.matches('html, head, body, title, meta, style, script, head *');
	}

	function boxReason(target) {
		if (!target.isConnected || !target.ownerDocument.defaultView) return 'missing';
		if (pageLevel(target)) return 'page-level';
		for (let node = target; node; node = parentBox(node)) {
			const style = getComputedStyle(node);
			if (node.matches('[hidden], [aria-hidden="true" i]') || style.display === 'none'
				|| style.visibility === 'hidden' || style.visibility === 'collapse' || style.contentVisibility === 'hidden'
				|| style.opacity === '0') return 'hidden';
			if (node !== target && node.matches('details:not([open])')
				&& !node.querySelector(':scope > summary')?.contains(target)) return 'hidden';
			if (/^inset\(50%/.test(style.clipPath) || /^rect\(0px, 0px, 0px, 0px\)$/.test(style.clip)) return 'zero-size';
		}
		return hasVisibleBox(target) ? '' : 'zero-size';
	}

	// The overlay belongs to the top document, including when the selected
	// element is inside one or more same-origin frames.
	function visibleRect(target, wholeBox) {
		const box = wholeBox ? target.getBoundingClientRect() : highlightRectOf(target);
		let { left, top, width, height } = box;
		for (let node = target; node; node = parentBox(node)) {
			const view = node.ownerDocument.defaultView;
			if (!view) return null;
			if (node === node.ownerDocument.documentElement) {
				if (left + width <= 0 || top + height <= 0 || left >= view.innerWidth || top >= view.innerHeight) return null;
				const frame = view.frameElement;
				if (frame) {
					const rect = frame.getBoundingClientRect();
					left += rect.left + frame.clientLeft;
					top += rect.top + frame.clientTop;
				}
			} else if (node !== target) {
				const style = getComputedStyle(node);
				const rect = node.getBoundingClientRect();
				if (style.overflowX !== 'visible' && (left + width <= rect.left || left >= rect.right)) return null;
				if (style.overflowY !== 'visible' && (top + height <= rect.top || top >= rect.bottom)) return null;
			}
		}
		return { left, top, width, height };
	}

	async function locateBox(target, wholeBox) {
		const initial = boxReason(target);
		if (initial) return { reason: initial };
		target.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' });
		await waitForPaint();
		const reason = boxReason(target);
		if (reason) return { reason };
		const rect = visibleRect(target, wholeBox);
		return rect ? { rect } : { reason: 'off-screen' };
	}

	function containerName(node, fallback) {
		const label = node.getAttribute('aria-label') || node.querySelector(':scope > summary, :scope > h1, :scope > h2, :scope > h3')?.textContent
			|| node.getAttribute('title') || '';
		return String(label).replace(/\s+/g, ' ').trim().slice(0, 60) || fallback;
	}

	// A card pinned near the top of the viewport, used when there is nothing
	// sensible to draw a highlight box around.
	function drawPageLevelCard(payload) {
		removeOverlay();
		const container = overlayContainer();
		// Page-level evidence always keeps its code, whatever the detail.
		const card = buildAnnotationCard(Object.assign({}, payload, { showCode: true }));
		if (!card) return null;
		container.appendChild(card);
		document.documentElement.appendChild(container);
		const margin = 16;
		styleBlock(card, {
			'left': `${window.scrollX + margin}px`,
			'top': `${window.scrollY + margin}px`,
			'max-width': `${Math.max(260, Math.min(460, document.documentElement.clientWidth - margin * 2))}px`,
		});
		return card;
	}

	/* What the last capture drew and where the page stood, so the worker can
	   ask whether the picture it then took shows that element. The auditor can
	   scroll the page, or start another tool on it, while a capture waits. */
	let captureStand = null;
	const CAPTURE_MOVE_PX = 1;

	// How far the page and every pane and frame around an element is scrolled.
	function scrollsAround(target) {
		const scrolls = [window.scrollX, window.scrollY];
		for (let node = target && parentBox(target); node; node = parentBox(node)) scrolls.push(node.scrollLeft, node.scrollTop);
		return scrolls;
	}

	function standOf(node, target) {
		const box = target && viewportRectOf(target);
		return { node, target, box, scrolls: scrollsAround(target) };
	}

	function captureStill() {
		const was = captureStand;
		if (!was) return { ok: true, still: false, moved: false };
		const now = standOf(was.node, was.target);
		const shifted = (a, b) => Math.abs(a - b) > CAPTURE_MOVE_PX;
		const drawn = was.node.isConnected && !document.getElementById(WALKER_OUTLINE_ID);
		const moved = !!was.box && ['x', 'y', 'width', 'height'].some(key => shifted(was.box[key], now.box[key]));
		const scrolled = now.scrolls.length !== was.scrolls.length || was.scrolls.some((offset, index) => shifted(offset, now.scrolls[index]));
		return { ok: true, still: drawn && !scrolled, moved };
	}

	async function prepareCapture(payload) {
		captureStand = null;
		// The walker outline stays on the page until the walker moves on, so
		// it must never appear in capture evidence — clear it before drawing
		// the highlight.
		removeWalkerOutline();
		removeOverlay();
		const { target, frameBlocked } = captureTarget(payload);
		if (!target) return { ok: false, reason: frameBlocked ? 'frame-blocked' : 'missing' };
		const { rect: direct, reason } = await locateBox(target, false);
		if (reason === 'missing') return { ok: false, reason };
		// A nearby outline is only a navigation aid. Evidence for invisible
		// content must show the code of the occurrence itself.
		if (reason && payload.description) {
			const card = drawPageLevelCard(payload);
			if (!card) return { ok: false, reason };
			captureStand = standOf(card, null);
			await waitForPaint();
			return {
				ok: true,
				pageLevel: true,
				rect: viewportRectOf(card),
				dpr: window.devicePixelRatio || 1,
				viewport: { width: window.innerWidth, height: window.innerHeight },
			};
		}

		if (reason) {
			if (reason === 'page-level') return { ok: false, reason, pageLevel: true };
			for (let ancestor = parentBox(target); ancestor && !pageLevel(ancestor); ancestor = parentBox(ancestor)) {
				const { rect } = await locateBox(ancestor, true);
				if (!target.isConnected) return { ok: false, reason: 'missing' };
				if (!rect) continue;
				const label = payload.containerLabel || ancestor.localName;
				const drawn = drawOverlay(rect, payload, label);
				if (payload.staged) stageOverlay(drawn, ancestor, payload, label);
				return { ok: true, staged: !!payload.staged, fallbackAncestor: true, reason, ancestorLabel: containerName(ancestor, payload.containerLabel || ancestor.localName) };
			}
			return { ok: false, reason };
		}
		const drawn = drawOverlay(direct, payload);
		if (payload.staged) stageOverlay(drawn, target, payload);
		const framed = payload.framed ? captureTarget(payload.framed).target : null;
		captureStand = standOf(drawn.box, framed || target);
		await waitForPaint();
		const rect = drawnRect(drawn);
		return {
			staged: !!payload.staged,
			ok: true,
			rect,
			dpr: window.devicePixelRatio || 1,
			viewport: { width: window.innerWidth, height: window.innerHeight },
		};
	}

	/* ---- Canvas contrast sampler: text-mask measurement ----
	   The worker needs three things from the page for each batch: the geometry
	   of the text runs it will sample, the guards that decide whether anything
	   may be asserted about them, and a calibration swatch present in both
	   captures. Nothing is drawn over the text — the pixels the worker reads
	   are the real page.

	   The measurement takes two captures of the same viewport: one as-is, one
	   with the flagged text made transparent by a user-origin sheet the WORKER
	   inserts (chrome.scripting.insertCSS with origin 'USER' — a user-origin
	   !important declaration outranks any author !important, and adds no DOM
	   node to the page). The page side owns the marker attribute the sheet
	   selects on, and owns the watchdog: clearing the attribute restores the
	   text whether or not the worker is still alive, so a terminated worker
	   can never strand a page with invisible text.

	   The sheet is a page mutation like any other, so it reaches the page
	   through the same AT-safe choke every injection uses. In AT-safe mode the
	   measurement is simply unavailable; there is no reduced fallback. */
	const CONTRAST_HIDE_ATTR = 'data-fettle-contrast-hide';
	const CONTRAST_SWATCH_ID = '__a11y-scanner-contrast-swatch';
	// Two non-greyscale calibration colours from the shared palette, where
	// every colour an injected surface paints is owned. A channel swap, a
	// gamma shift or a display filter moves them differently from each other,
	// which a single grey could hide.
	function swatchColour(hex) {
		return {
			hex: hex,
			r: parseInt(hex.slice(1, 3), 16),
			g: parseInt(hex.slice(3, 5), 16),
			b: parseInt(hex.slice(5, 7), 16),
		};
	}
	const CONTRAST_SWATCH_HALF_PX = 8;
	const CONTRAST_TEXT_DILATE_PX = 2;   // ACT afw4f7: the glyph box plus one
	                                     // pixel each edge; two absorbs
	                                     // sub-pixel rounding at high DPR.
	// The text stays hidden only between two captures ~650 ms apart, so a two
	// second unconditional teardown is far longer than the window it guards.
	const CONTRAST_WATCHDOG_MS = 2000;

	let contrastGuardState = null;

	function parseFontWeight(weight) {
		if (weight === 'bold') return 700;
		if (weight === 'normal') return 400;
		var n = parseInt(weight, 10);
		return isFinite(n) ? n : 400;
	}

	// Chrome keeps oklch(), lab(), color(display-p3 …) and some color-mix()
	// results in their own syntax in computed styles. The measurement reads
	// rgb(), so anything else is painted on a one-pixel canvas and read back as
	// sRGB. The same colour is also painted on a Display P3 canvas: a colour
	// outside sRGB is clamped on the first canvas, and only the wider one shows
	// it, so the two are compared and a colour outside sRGB is refused rather
	// than measured as its clamped neighbour.
	const SRGB_CHANNEL_SLACK = 3;
	let colourProbe = null;

	function p3ToSrgb255(channels) {
		const linear = channels.map(value => {
			const c = value / 255;
			return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
		});
		const r = 1.2249401 * linear[0] - 0.2249402 * linear[1];
		const g = -0.0420569 * linear[0] + 1.0420571 * linear[1];
		const b = -0.0196376 * linear[0] - 0.0786361 * linear[1] + 1.0982735 * linear[2];
		return [r, g, b].map(value => {
			const encoded = value <= 0.0031308 ? 12.92 * value : 1.055 * Math.pow(Math.max(value, 0), 1 / 2.4) - 0.055;
			return encoded * 255;
		});
	}

	/* A computed colour as rgb()/rgba() text: { css } when it can be, { reason }
	   when it cannot. rgb() values pass through untouched. */
	function readableColour(value) {
		const text = String(value || '').trim();
		if (/^rgba?\(/i.test(text)) return { css: text };
		if (!text || typeof OffscreenCanvas !== 'function' || !CSS.supports('color', text)) {
			return { reason: 'the text colour could not be read' };
		}
		try {
			if (!colourProbe) {
				colourProbe = {
					srgb: new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }),
					p3: new OffscreenCanvas(1, 1).getContext('2d', { colorSpace: 'display-p3', willReadFrequently: true }),
				};
			}
			const pixels = ['srgb', 'p3'].map(key => {
				const ctx = colourProbe[key];
				ctx.clearRect(0, 0, 1, 1);
				ctx.fillStyle = text;
				ctx.fillRect(0, 0, 1, 1);
				return Array.from(ctx.getImageData(0, 0, 1, 1).data);
			});
			const alpha = pixels[0][3];
			if (alpha === 0) return { reason: 'the text colour could not be read' };
			// A translucent colour is refused later for its alpha; premultiplied
			// storage makes its channels too coarse to compare here.
			if (alpha === 255) {
				const wide = p3ToSrgb255(pixels[1].slice(0, 3));
				const inside = wide.every((channel, at) => Math.abs(channel - pixels[0][at]) <= SRGB_CHANNEL_SLACK);
				if (!inside) return { reason: 'the text colour is outside the standard colour range' };
			}
			const rgb = pixels[0].slice(0, 3).join(', ');
			return { css: alpha === 255 ? 'rgb(' + rgb + ')' : 'rgba(' + rgb + ', ' + (alpha / 255) + ')' };
		} catch (err) {
			return { reason: 'the text colour could not be read' };
		}
	}

	// Alpha of a computed colour string, which readableColour has already made
	// rgb()/rgba(). The panel-side parser lives in shared/contrast.js, which is
	// deliberately not a content-script dependency.
	function computedAlpha(value) {
		const match = String(value || '').match(/^rgba?\(([^)]+)\)$/i);
		if (!match) return 1;
		const parts = match[1].split(/[\s,/]+/).filter(part => part !== '');
		if (parts.length < 4) return 1;
		const alpha = parseFloat(parts[3]);
		return isFinite(alpha) ? alpha : 1;
	}

	function rectsIntersect(a, b) {
		return !(b.left >= a.x + a.width || b.right <= a.x || b.top >= a.y + a.height || b.bottom <= a.y);
	}

	/* The sampling windows for one element: its OWN direct text runs, never
	   the element box. A padded box or a wide box over a gradient is mostly
	   pixels no glyph touches, and a descendant's text belongs to the
	   descendant's own computed size and weight. Ranges are taken over the
	   element's child text nodes one at a time, so nothing a child element
	   paints enters the window. */
	function textRunWindows(el) {
		const windows = [];
		const nodes = el.childNodes;
		for (let i = 0; i < nodes.length; i++) {
			const node = nodes[i];
			if (node.nodeType !== 3) continue;
			const text = node.nodeValue || '';
			if (!/\S/.test(text)) continue;
			let rects = [];
			try {
				const range = document.createRange();
				range.setStart(node, 0);
				range.setEnd(node, text.length);
				rects = Array.from(range.getClientRects());
			} catch (err) {
				return null; // an unreadable range is not a window we may sample
			}
			rects.forEach(rect => {
				if (rect.width < 1 || rect.height < 1) return;
				windows.push({
					x: rect.left - CONTRAST_TEXT_DILATE_PX,
					y: rect.top - CONTRAST_TEXT_DILATE_PX,
					width: rect.width + CONTRAST_TEXT_DILATE_PX * 2,
					height: rect.height + CONTRAST_TEXT_DILATE_PX * 2,
				});
			});
		}
		return windows;
	}

	function directText(el) {
		let text = '';
		const nodes = el.childNodes;
		for (let i = 0; i < nodes.length; i++) {
			if (nodes[i].nodeType === 3) text += nodes[i].nodeValue || '';
		}
		return text;
	}

	// A CSS mask fades or cuts what is painted after the glyphs, as a filter
	// does, so the captured pixels are not the colour the style names.
	function hasMaskPaint(style) {
		return ['maskImage', 'webkitMaskImage', 'maskBorderSource', 'webkitMaskBoxImageSource'].some(key => {
			const value = style[key];
			return !!value && value !== 'none';
		});
	}

	/* Paint safety: a filter, a backdrop filter, a blend mode, a mask or partial
	   opacity anywhere between the text and the document element changes the
	   pixels after the glyphs are painted, so the captured colours are no
	   longer the pair WCAG names. Returns a reason, or '' when the paint path
	   is clean. */
	function contrastPaintReason(el, style) {
		const colour = readableColour(style.color);
		if (colour.reason) return colour.reason;
		if (computedAlpha(colour.css) !== 1) return 'the text colour is partly transparent';
		const fill = style.webkitTextFillColor || style.WebkitTextFillColor;
		if (fill && fill !== style.color) return 'the text is filled with a second colour';
		return contrastLayerReason(el, style);
	}

	// The part of the paint path the element shares with everything inside it.
	function contrastLayerReason(el, style) {
		let node = el;
		while (node && node.nodeType === 1) {
			const ancestor = node === el ? style : window.getComputedStyle(node);
			if (ancestor.filter && ancestor.filter !== 'none') return 'the text sits inside a filter';
			const backdrop = ancestor.backdropFilter || ancestor.webkitBackdropFilter;
			if (backdrop && backdrop !== 'none') return 'the text sits inside a backdrop filter';
			if (ancestor.mixBlendMode && ancestor.mixBlendMode !== 'normal') return 'the text sits inside a blend mode';
			if (parseFloat(ancestor.opacity) !== 1) return 'the text sits inside a transparency layer';
			if (hasMaskPaint(ancestor)) return 'the text sits inside a mask';
			if (node === document.documentElement) break;
			node = node.parentElement;
		}
		return '';
	}

	/* Mask completeness: anything that paints text in a colour the hide rule
	   does not reach would survive into capture B and be read as background.
	   The pseudo-element check is the cheap one — a computed colour on
	   ::first-line, ::first-letter or ::marker that differs from the
	   element's own. Limits worth knowing: ::selection cannot be read through
	   getComputedStyle in Chromium, and a pseudo-element rule that sets the
	   SAME colour as the element is invisible to this test (harmless, since
	   the hide rule reaches the element itself). */
	function contrastMaskReason(el, style) {
		const pseudos = ['::first-line', '::first-letter', '::marker'];
		for (let i = 0; i < pseudos.length; i++) {
			try {
				const pseudo = window.getComputedStyle(el, pseudos[i]);
				if (pseudo && pseudo.color && pseudo.color !== style.color) {
					return 'part of the text is styled separately';
				}
			} catch (err) { /* the browser does not expose this pseudo-element */ }
		}
		const candidates = [el].concat(Array.from(el.querySelectorAll('*')));
		for (let i = 0; i < candidates.length; i++) {
			const nodeStyle = window.getComputedStyle(candidates[i]);
			const clip = nodeStyle.backgroundClip || nodeStyle.webkitBackgroundClip;
			if (clip === 'text') return 'the text is painted from a background image';
		}
		return '';
	}

	/* Motion: a capture is one frame, so anything that can change between the
	   two captures makes the difference meaningless. The stability pair the
	   worker takes is the backstop; these are the cheap page-side checks. */
	function contrastMotionReason(el, windows) {
		try {
			if (el.getAnimations && el.getAnimations({ subtree: true }).length) return 'the text is animating';
		} catch (err) { /* older engine — the stability pair still guards this */ }
		let node = el.parentElement;
		while (node) {
			try {
				if (node.getAnimations && node.getAnimations().length) return 'the text sits inside an animation';
			} catch (err) { /* as above */ }
			if (node === document.documentElement) break;
			node = node.parentElement;
		}
		const media = document.querySelectorAll('video, canvas, img, picture');
		for (let i = 0; i < media.length; i++) {
			const node2 = media[i];
			const tag = node2.tagName;
			if (tag === 'IMG' || tag === 'PICTURE') {
				const src = String(node2.currentSrc || node2.src || '').toLowerCase();
				// Format-level, not frame-level: a still GIF or WebP is treated
				// as if it could animate rather than decoded to find out.
				if (!/\.(gif|apng|webp)([?#]|$)/.test(src) && !/^data:image\/(gif|apng|webp)/.test(src)) continue;
			}
			const rect = node2.getBoundingClientRect();
			if (windows.some(window2 => rectsIntersect(window2, rect))) return 'moving content sits behind the text';
		}
		const active = document.activeElement;
		if (active && active !== document.body) {
			const editable = active.matches && active.matches('input, textarea, [contenteditable=""], [contenteditable="true"]');
			if (editable && windows.some(window2 => rectsIntersect(window2, active.getBoundingClientRect()))) {
				return 'a text cursor is blinking over the text';
			}
		}
		return '';
	}

	/* The 1.4.3 logotype exception, drawn generously: any hit downgrades a
	   FAIL to a manual check, and a logotype that passes is still a pass. */
	function contrastLogotype(el) {
		let node = el;
		let depth = 0;
		while (node && node.nodeType === 1 && depth <= 2) {
			if (node.matches && node.matches('[class*="logo" i], [id*="logo" i], [class*="brand" i]')) return true;
			node = node.parentElement;
			depth += 1;
		}
		const banner = el.closest && el.closest('header, [role="banner"]');
		if (banner) {
			const links = Array.from(banner.querySelectorAll('a[href]'));
			const home = links.find(link => {
				try {
					const url = new URL(link.href, location.href);
					return url.origin === location.origin && url.pathname === '/';
				} catch (err) { return false; }
			});
			if (home && (home === el || home.contains(el) || el.contains(home))) return true;
		}
		return false;
	}

	/* Everything the worker needs about one flagged element. `eligible` false
	   never means "assume a failure" — it means the worker records the stated
	   reason and the review item stays a manual check. */
	function contrastEntryFor(selector) {
		const el = findElement(selector);
		if (!el || !hasVisibleBox(el)) {
			return { selector, found: false, inViewport: false, eligible: false, reason: 'the element could not be found on the page' };
		}
		if (el.namespaceURI && el.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
			return { selector, found: true, inViewport: true, eligible: false, reason: 'the text is drawn in SVG' };
		}
		const box = el.getBoundingClientRect();
		const inViewport = box.top >= 0 && box.left >= 0
			&& box.bottom <= window.innerHeight && box.right <= window.innerWidth
			&& box.width >= 1 && box.height >= 1;
		if (!inViewport) return { selector, found: true, inViewport: false };

		const style = window.getComputedStyle(el);
		const entry = {
			selector,
			found: true,
			inViewport: true,
			eligible: false,
			reason: '',
			logotype: contrastLogotype(el),
			fgColor: readableColour(style.color).css || '',
			fontSizePx: parseFloat(style.fontSize) || 0,
			fontWeight: parseFontWeight(style.fontWeight),
			windows: [],
		};

		const text = directText(el);
		if (!/\S/.test(text)) {
			entry.reason = 'the element holds no text of its own';
			return entry;
		}
		// axe's own spirit: a run with no letters or digits carries no
		// judgement about legibility.
		let hasWord = false;
		try { hasWord = /[\p{L}\p{N}]/u.test(text); }
		catch (err) { hasWord = /[a-z0-9]/i.test(text); }
		if (!hasWord) {
			entry.reason = 'the text has no letters or digits';
			return entry;
		}
		const windows = textRunWindows(el);
		if (!windows || !windows.length) {
			entry.reason = 'the element holds no text of its own';
			return entry;
		}
		const clipped = windows.some(window2 => window2.x < 0 || window2.y < 0
			|| window2.x + window2.width > window.innerWidth
			|| window2.y + window2.height > window.innerHeight);
		if (clipped) {
			entry.reason = 'the text is not fully in view';
			return entry;
		}
		entry.windows = windows;

		if (style.textShadow && style.textShadow !== 'none') {
			entry.reason = 'the text has a shadow';
			return entry;
		}
		if (parseFloat(style.webkitTextStrokeWidth || '0') > 0) {
			entry.reason = 'the text has a stroke';
			return entry;
		}
		if (el.matches(':disabled') || (el.closest && (el.closest(':disabled') || el.closest('[aria-disabled="true"]') || el.closest('[inert]')))) {
			entry.reason = 'the element is disabled or inert';
			return entry;
		}
		const paint = contrastPaintReason(el, style);
		if (paint) { entry.reason = paint; return entry; }
		const mask = contrastMaskReason(el, style);
		if (mask) { entry.reason = mask; return entry; }
		const motion = contrastMotionReason(el, windows);
		if (motion) { entry.reason = motion; return entry; }

		entry.eligible = true;
		return entry;
	}

	/* The calibration swatch: two known colours the worker reads back out of
	   capture A. A channel swap, a colour-management conversion, a display
	   filter or a scaling artefact shows up as a delta and disables every
	   assertion for the run. It has to miss every sampled window, or it would
	   be read as text — so the windows are computed first and the swatch takes
	   a corner none of them reaches. When every corner collides there is no
	   calibration, and the measurement stays advisory. */
	function placeContrastSwatch(windows) {
		const width = CONTRAST_SWATCH_HALF_PX * 2;
		const height = CONTRAST_SWATCH_HALF_PX;
		// The client box, not innerWidth/innerHeight: those include classic
		// scrollbars, and a corner placed under a scrollbar is read back as
		// the scrollbar's colour, failing calibration for the whole run.
		const viewWidth = document.documentElement.clientWidth || window.innerWidth;
		const viewHeight = document.documentElement.clientHeight || window.innerHeight;
		const corners = [
			{ x: viewWidth - width, y: viewHeight - height },
			{ x: 0, y: viewHeight - height },
			{ x: viewWidth - width, y: 0 },
			{ x: 0, y: 0 },
		];
		const spot = corners.find(corner => corner.x >= 0 && corner.y >= 0 && !windows.some(window2 => rectsIntersect(
			{ x: window2.x - 1, y: window2.y - 1, width: window2.width + 2, height: window2.height + 2 },
			{ left: corner.x, top: corner.y, right: corner.x + width, bottom: corner.y + height }
		)));
		if (!spot) return null;
		const host = document.createElement('div');
		host.id = CONTRAST_SWATCH_ID;
		host.setAttribute('aria-hidden', 'true');
		const base = 'margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;'
			+ 'opacity:1!important;filter:none!important;backdrop-filter:none!important;mix-blend-mode:normal!important;'
			+ 'transform:none!important;transition:none!important;animation:none!important;';
		host.style.cssText = 'position:fixed!important;left:' + spot.x + 'px!important;top:' + spot.y + 'px!important;'
			+ 'width:' + width + 'px!important;height:' + height + 'px!important;display:flex!important;'
			+ 'z-index:2147483647!important;pointer-events:none!important;background:transparent!important;' + base;
		const colours = [swatchColour(ScannerPalette.calibrationA), swatchColour(ScannerPalette.calibrationB)];
		colours.forEach(colour => {
			const half = document.createElement('div');
			half.style.cssText = 'width:' + CONTRAST_SWATCH_HALF_PX + 'px!important;height:' + height + 'px!important;'
				+ 'background-color:' + colour.hex + '!important;'
				+ 'background-image:none!important;' + base;
			host.appendChild(half);
		});
		document.documentElement.appendChild(host);
		return {
			rect: { x: spot.x, y: spot.y, width: width, height: height },
			halfWidth: CONTRAST_SWATCH_HALF_PX,
			colours: colours,
		};
	}

	function clearContrastMarks() {
		document.querySelectorAll('[' + CONTRAST_HIDE_ATTR + ']').forEach(el => el.removeAttribute(CONTRAST_HIDE_ATTR));
	}

	function removeContrastSwatch() {
		const swatch = document.getElementById(CONTRAST_SWATCH_ID);
		if (swatch && swatch.parentNode) swatch.parentNode.removeChild(swatch);
	}

	/* Unconditional teardown. Clearing the marker attribute is what actually
	   brings the text back — the worker's sheet selects on it — so this
	   restores the page even when the worker has gone away, and asks the
	   worker to drop the sheet as well when it is still there. */
	function contrastTeardown(askWorker) {
		if (contrastGuardState) {
			clearTimeout(contrastGuardState.timer);
			window.removeEventListener('pagehide', contrastGuardState.onLeave);
			document.removeEventListener('visibilitychange', contrastGuardState.onLeave);
			contrastGuardState = null;
		}
		clearContrastMarks();
		removeContrastSwatch();
		revealStaged();
		if (askWorker) {
			try {
				const result = chrome.runtime.sendMessage({ type: 'scanner:contrast-unhide' });
				if (result && typeof result.catch === 'function') result.catch(() => { /* worker gone */ });
			} catch (err) { /* extension reloading */ }
		}
	}

	function armContrastWatchdog(ms) {
		if (contrastGuardState) {
			clearTimeout(contrastGuardState.timer);
			window.removeEventListener('pagehide', contrastGuardState.onLeave);
			document.removeEventListener('visibilitychange', contrastGuardState.onLeave);
		}
		const onLeave = () => contrastTeardown(true);
		contrastGuardState = { timer: setTimeout(() => contrastTeardown(true), ms), onLeave };
		window.addEventListener('pagehide', onLeave);
		document.addEventListener('visibilitychange', onLeave);
	}

	/* One batch: scroll the first unmeasured element into view, then report
	   every flagged element that is now fully inside the viewport. The worker
	   takes one capture set for the whole batch instead of one per element. */
	async function contrastBatch(payload) {
		const selectors = Array.isArray(payload.selectors) ? payload.selectors : [];
		// Nothing the Scanner draws may sit over the pixels being measured.
		removeWalkerOutline();
		contrastTeardown(false);
		concealStaged(CONTRAST_WATCHDOG_MS * 5);
		const anchor = findElement(payload.scrollTo || selectors[0]);
		if (anchor && typeof anchor.scrollIntoView === 'function') {
			anchor.scrollIntoView({ block: 'center', inline: 'nearest' });
		}
		await waitForPaint();
		const entries = selectors.map(contrastEntryFor);
		const windows = entries.filter(entry => entry.eligible).reduce((all, entry) => all.concat(entry.windows), []);
		// Mark before the swatch goes in, so the sheet the worker inserts next
		// selects exactly the elements measured in this batch.
		entries.forEach(entry => {
			if (!entry.eligible) return;
			const el = findElement(entry.selector);
			if (el) el.setAttribute(CONTRAST_HIDE_ATTR, String(payload.token || '1'));
		});
		const swatch = windows.length ? placeContrastSwatch(windows) : null;
		// Housekeeping teardown in case the worker never comes back for the
		// hide step; the marker alone hides nothing.
		armContrastWatchdog(CONTRAST_WATCHDOG_MS * 5);
		await waitForPaint();
		return {
			ok: true,
			entries,
			swatch,
			dpr: window.devicePixelRatio || 1,
			viewport: { width: window.innerWidth, height: window.innerHeight },
			forcedColors: !!(window.matchMedia && window.matchMedia('(forced-colors: active)').matches),
			theme: window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
		};
	}

	// Armed immediately before the worker inserts the hide sheet, so the text
	// can never stay transparent for longer than the watchdog.
	async function contrastArmHide() {
		armContrastWatchdog(CONTRAST_WATCHDOG_MS);
		await waitForPaint();
		return { ok: true };
	}

	// Bring the text back. The swatch stays for the repeat capture, so the
	// stability pair compares two identical page states.
	async function contrastShowText() {
		clearContrastMarks();
		if (contrastGuardState) {
			clearTimeout(contrastGuardState.timer);
			contrastGuardState.timer = setTimeout(() => contrastTeardown(true), CONTRAST_WATCHDOG_MS * 5);
		}
		await waitForPaint();
		return { ok: true };
	}

	function contrastCleanup() {
		contrastTeardown(false);
		return { ok: true };
	}

	// ---- Region selection for custom-size evidence captures: the auditor
	// drags a rectangle over the part of the page
	// worth capturing, instead of always taking the whole viewport. The
	// selection layer is temporary and is removed BEFORE the worker captures,
	// so it can never appear in the evidence. Escape cancels. Two input
	// routes share one current rect (WCAG 2.5.7 – dragging must have a
	// non-drag alternative): drag a rectangle, or use the arrow keys to
	// place and Shift+arrows to resize a box, then Enter to confirm. The
	// keyboard maths lives in ScannerHelpers.nudgeRegionRect (pure, smoke-
	// tested); the full-viewport capture button remains the overlay-free
	// route to the same evidence and the only route in AT-safe mode.
	const REGION_ID = '__a11y-scanner-region';

	let activeRegionCancel = null;

	/* Escape inside the layer only reaches this page when the page holds
	   keyboard focus. A selection started from the side panel leaves focus
	   in the panel, so the panel needs a route to the same cancel: this one.
	   It runs the very cancel Escape runs, so the pending selectRegion()
	   promise resolves with the identical cancelled result and every caller
	   downstream is unchanged. */
	function cancelRegion() {
		if (!activeRegionCancel) return { ok: true, cancelled: false };
		activeRegionCancel();
		return { ok: true, cancelled: true };
	}

	function selectRegion() {
		// Only one selection at a time — a new request cancels the old one.
		if (activeRegionCancel) activeRegionCancel();
		return new Promise(resolve => {
			// The layer takes real focus so the keyboard route works from the
			// first keypress. Focus is restored on every exit – the caller
			// announces the consequence before this mode starts.
			const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
			const instructionText = 'Drag to choose the area, or press the arrow keys to place a box. Shift with the arrow keys resizes it. Press Enter to capture, or Escape to cancel.';
			const container = document.createElement('div');
			container.id = REGION_ID;
			// Focus lands here, so the layer must be exposed: a dialog whose
			// accessible name is the same instruction the banner shows.
			container.setAttribute('role', 'dialog');
			container.setAttribute('aria-label', instructionText);
			container.setAttribute('tabindex', '-1');
			styleBlock(container, {
				'position': 'fixed',
				'inset': '0',
				'z-index': Z_INDEX,
				'cursor': 'crosshair',
				'background': ScannerPalette.overlayScrim,
				'outline': 'none',
			});

			const instruction = document.createElement('div');
			instruction.textContent = instructionText;
			styleBlock(instruction, {
				'position': 'fixed',
				'top': '12px',
				'left': '50%',
				'transform': 'translateX(-50%)',
				// The suite's inverse banner pair, on the scrim this layer
				// already draws.
				'background': ScannerPalette.overlayInverseBg,
				'color': ScannerPalette.overlayInverseText,
				'border': `1px solid ${ScannerPalette.overlayInverseText}`,
				'border-radius': '4px',
				'padding': '8px 12px',
				'font-family': '-apple-system, "Segoe UI", Roboto, Arial, sans-serif',
				'font-size': '16px',
				'line-height': '1.5',
				'pointer-events': 'none',
				'z-index': Z_INDEX,
			});
			container.appendChild(instruction);

			const rectEl = document.createElement('div');
			styleBlock(rectEl, {
				'position': 'fixed',
				'display': 'none',
				'border': `2px solid ${annotationLook.hex}`,
				'background': annotationLook.fill,
				'box-shadow': `0 0 0 1px ${annotationLook.glow}`,
				'outline': `2px solid ${annotationLook.band}`,
				'outline-offset': '1px',
				'forced-color-adjust': 'none',
				'pointer-events': 'none',
				'box-sizing': 'border-box',
				'z-index': Z_INDEX,
			});
			container.appendChild(rectEl);

			let start = null;      // pointer drag origin, while a drag is live
			let shownRect = null;  // the one current rect – pointer- or keyboard-drawn
			let finished = false;

			function currentRect(event) {
				const x1 = Math.min(start.x, event.clientX);
				const y1 = Math.min(start.y, event.clientY);
				return {
					x: Math.max(0, x1),
					y: Math.max(0, y1),
					width: Math.min(window.innerWidth, Math.max(start.x, event.clientX)) - Math.max(0, x1),
					height: Math.min(window.innerHeight, Math.max(start.y, event.clientY)) - Math.max(0, y1),
				};
			}

			function paintRect(r) {
				styleBlock(rectEl, {
					'display': 'block',
					'left': `${r.x}px`,
					'top': `${r.y}px`,
					'width': `${r.width}px`,
					'height': `${r.height}px`,
				});
			}

			// The keyboard box starts centred at roughly 240×160, clamped to
			// the viewport; the first arrow press reveals it, later presses
			// move or resize it through ScannerHelpers.nudgeRegionRect.
			function keyboardStartRect() {
				const vw = window.innerWidth;
				const vh = window.innerHeight;
				const width = Math.max(8, Math.min(240, vw));
				const height = Math.max(8, Math.min(160, vh));
				return {
					x: Math.max(0, Math.round((vw - width) / 2)),
					y: Math.max(0, Math.round((vh - height) / 2)),
					width,
					height,
				};
			}

			function restoreFocus() {
				// Guarded – the opener may have gone while the layer was up.
				if (opener && opener.isConnected && typeof opener.focus === 'function') {
					try { opener.focus({ preventScroll: true }); } catch (err) { /* opener unfocusable now */ }
				}
			}

			function finish(result) {
				if (finished) return;
				finished = true;
				activeRegionCancel = null;
				document.removeEventListener('keydown', onKeydown, true);
				container.remove();
				restoreFocus();
				// The capture follows immediately, so the layer's removal must
				// have painted first — otherwise the tint would be in the shot.
				if (result.ok) waitForPaint().then(() => resolve(result));
				else resolve(result);
			}

			function onKeydown(event) {
				if (event.key === 'Escape') {
					event.preventDefault();
					event.stopPropagation();
					finish({ ok: false, cancelled: true, error: 'Area selection cancelled.' });
					return;
				}
				if (event.key === 'Enter') {
					event.preventDefault();
					event.stopPropagation();
					// The same slip threshold as pointerup – a sub-8px box is
					// never a selection, so Enter with none shown does nothing.
					if (!shownRect || shownRect.width < 8 || shownRect.height < 8) return;
					finish({
						ok: true,
						rect: shownRect,
						dpr: window.devicePixelRatio || 1,
						viewport: { width: window.innerWidth, height: window.innerHeight },
					});
					return;
				}
				if (!/^Arrow(Left|Right|Up|Down)$/.test(event.key)) return;
				const helpers = window.ScannerHelpers;
				if (!helpers || !helpers.nudgeRegionRect) return;
				event.preventDefault();
				event.stopPropagation();
				start = null; // a keyboard nudge takes over from any live drag
				if (!shownRect) {
					shownRect = keyboardStartRect();
				} else {
					const step = event.ctrlKey ? 4 : 24; // Ctrl+arrow is the fine step
					shownRect = helpers.nudgeRegionRect(
						shownRect,
						event.key,
						event.shiftKey,
						{ width: window.innerWidth, height: window.innerHeight },
						step
					);
				}
				paintRect(shownRect);
			}

			container.addEventListener('pointerdown', event => {
				if (event.button !== 0) return;
				event.preventDefault();
				start = { x: event.clientX, y: event.clientY };
				container.setPointerCapture(event.pointerId);
			});
			container.addEventListener('pointermove', event => {
				if (!start) return;
				// A live drag owns the one current rect – it replaces any
				// keyboard-drawn box, exactly as a keyboard nudge replaces it.
				shownRect = currentRect(event);
				paintRect(shownRect);
			});
			container.addEventListener('pointerup', event => {
				if (!start) return;
				const r = currentRect(event);
				// A tiny drag is a slip, not a selection — keep the layer up so
				// the auditor can try again (Escape remains the way out).
				if (r.width < 8 || r.height < 8) {
					start = null;
					shownRect = null;
					styleBlock(rectEl, { 'display': 'none' });
					return;
				}
				finish({
					ok: true,
					rect: r,
					dpr: window.devicePixelRatio || 1,
					viewport: { width: window.innerWidth, height: window.innerHeight },
				});
			});

			document.addEventListener('keydown', onKeydown, true);
			activeRegionCancel = () => finish({ ok: false, cancelled: true, error: 'Area selection cancelled.' });
			document.documentElement.appendChild(container);
			try { container.focus({ preventScroll: true }); } catch (err) { /* focus is a progressive enhancement */ }
		});
	}

	// ---- Element walker ----
	// Moves between the detected instances of an element type so the current
	// check can be inspected in place: scroll into view, outline the instance,
	// and report "n of m" back. The instance list is resolved live from the
	// DOM on every move — the page is the source of truth; only the cursor
	// position is stored, worker-side, in the one guided state.
	// The outline marks where the walker is, so it stays until the walker
	// moves on, the overlay is cleared, a capture is taken or the page goes:
	// an auditor reading the page is exactly who it is drawn for, and it used
	// to disappear while they were still looking at it.
	// AT-safe mode is enforced upstream by the injection choke.

	const WALKER_OUTLINE_ID = '__a11y-scanner-walker-outline';

	// Code-only or invisible elements have no
	// rendered box, so outlining them drew a stray ~10px box at the page
	// corner. The walker only visits instances with a visible box that is in
	// the layout; element-detect.js stays layout-free by design, so the
	// filter lives here.
	function walkerVisibleInstance(el) {
		return hasVisibleBox(el)
			&& typeof el.getClientRects === 'function' && el.getClientRects().length > 0;
	}

	function walkerInstances(typeId) {
		if (typeof window.ScannerElementDetect === 'undefined' || !window.ScannerElementDetect.detectPageElementInstances) return null;
		const list = window.ScannerElementDetect.detectPageElementInstances(document, typeId);
		if (!list) return list;
		// Both walker:move and walker:counts resolve through here, so counts
		// and movement always agree. A filtered-to-empty list falls through to
		// the existing honest no-instances refusal.
		return list.filter(walkerVisibleInstance);
	}

	// The other half of the walker's partition: the instances the visibility
	// filter sets aside. Evidence genuinely lives in code (display: none
	// blocks, the hidden attribute, content a menu or a dialog only reveals on
	// interaction), so the remainder is named rather than dropped. It does not
	// reach template content: that is a separate document fragment, which
	// document.querySelectorAll never walks, so the detector finds nothing
	// there to partition. Layout is read here and nowhere else —
	// element-detect.js stays layout-free by design.
	// Capped on the check-detect NODE_CAP idiom: the true total is always
	// reported, only the first CODE_ONLY_CAP become listed snippets.
	const CODE_ONLY_CAP = 20;
	const CODE_ONLY_SNIPPET_CHARS = 300;

	function walkerCodeOnlyInstances(typeId) {
		if (typeof window.ScannerElementDetect === 'undefined' || !window.ScannerElementDetect.detectPageElementInstances) return null;
		const list = window.ScannerElementDetect.detectPageElementInstances(document, typeId);
		if (!list) return list;
		// The exact complement of walkerInstances over the same live detector
		// run, so a count can never be double-reported or lost.
		return list.filter(el => !walkerVisibleInstance(el));
	}

	function walkerCounts(typeIds) {
		const counts = {};
		const codeOnly = {};
		(Array.isArray(typeIds) ? typeIds : []).forEach(typeId => {
			const id = String(typeId);
			const shown = walkerInstances(id);
			const hidden = walkerCodeOnlyInstances(id);
			counts[typeId] = shown ? shown.length : 0;
			codeOnly[typeId] = hidden ? hidden.length : 0;
		});
		return { ok: true, counts, codeOnly };
	}

	// The code-only remainder as evidence: a short selector caption and a
	// capped outerHTML snippet per instance, in the { target, html } shape the
	// panel's problem-code block already renders. The cap is applied here,
	// before the panel escapes the snippet, so a page cannot inflate panel DOM
	// through entity expansion. Nothing on the page is touched.
	function walkerCodeInstances(typeIds) {
		const instances = {};
		(Array.isArray(typeIds) ? typeIds : []).forEach(typeId => {
			const id = String(typeId);
			const list = walkerCodeOnlyInstances(id) || [];
			instances[typeId] = {
				total: list.length,
				items: list.slice(0, CODE_ONLY_CAP).map(el => ({
					target: dialogSelectorFor(el),
					html: String(el.outerHTML || '').slice(0, CODE_ONLY_SNIPPET_CHARS),
				})),
			};
		});
		return { ok: true, instances };
	}

	// A code-only instance has no box to point at, so its evidence is the
	// pinned annotation card the page-level capture route already draws — the
	// same buildAnnotationCard, with the markup on it and no criterion tags:
	// the card records what is in the page, and the auditor judges. The
	// instance is re-resolved live from its (typeId, index), exactly as
	// walkerMove does, because the DOM is the source of truth and the index
	// may have gone stale since the panel listed it.
	async function walkerCodeCard(payload) {
		removeWalkerOutline();
		const typeId = String((payload && payload.typeId) || '');
		const list = walkerCodeOnlyInstances(typeId);
		if (list === null) return { ok: false, error: 'Element detection module missing.' };
		const index = Number.isInteger(payload && payload.index) ? payload.index : -1;
		if (index < 0 || index >= list.length) {
			return { ok: false, stale: true, error: 'That element is no longer in the page code. The list has been refreshed.' };
		}
		const el = list[index];
		const card = drawPageLevelCard({
			description: String((payload && payload.description) || ''),
			codeSnippet: String(el.outerHTML || '').slice(0, CODE_ONLY_SNIPPET_CHARS),
			includeTags: false,
			tags: [],
		});
		await waitForPaint();
		return {
			ok: true,
			pageLevel: true,
			rect: viewportRectOf(card),
			dpr: window.devicePixelRatio || 1,
			viewport: { width: window.innerWidth, height: window.innerHeight },
		};
	}

	// A short descriptor for announcements: tag plus the nearest thing to an
	// accessible name (label attribute or trimmed text), clipped.
	function walkerInstanceLabel(el) {
		const tag = (el.tagName || '').toLowerCase();
		const name = (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title'))) || el.textContent || '';
		const trimmed = String(name).trim().replace(/\s+/g, ' ');
		const short = trimmed.length > 60 ? `${trimmed.slice(0, 57)}…` : trimmed;
		return short ? `${tag} “${short}”` : tag;
	}

	// Real keyboard focus is the natural inspection tool only for links and
	// native form fields — everything else is outline-and-scroll only. Focus
	// is given solely on the card's explicit Focus-instance action, never on
	// plain next/previous navigation, so walking instances can never become
	// the uninvited focus movement the tool itself audits against.
	function walkerFocusTarget(el) {
		if (!el.matches) return false;
		try {
			if (!el.matches('a[href], input, select, textarea, button, [role="searchbox"]')) return false;
		} catch (err) {
			return false;
		}
		return !el.disabled;
	}

	function drawWalkerOutline(el) {
		const existing = document.getElementById(WALKER_OUTLINE_ID);
		if (existing) existing.remove();
		if (!el.getBoundingClientRect) return;
		const r = el.getBoundingClientRect();
		const outline = document.createElement('div');
		outline.id = WALKER_OUTLINE_ID;
		outline.setAttribute('aria-hidden', 'true');
		styleBlock(outline, {
			'position': 'absolute',
			'left': `${r.left + window.scrollX - 5}px`,
			'top': `${r.top + window.scrollY - 5}px`,
			'width': `${r.width + 10}px`,
			'height': `${r.height + 10}px`,
			'border': `3px dashed ${annotationLook.hex}`,
			'border-radius': '4px',
			'box-shadow': `0 0 0 2px ${annotationLook.glow}`,
			'outline': `2px solid ${annotationLook.band}`,
			'outline-offset': '2px',
			'forced-color-adjust': 'none',
			'box-sizing': 'border-box',
			'pointer-events': 'none',
			'z-index': Z_INDEX,
		});
		document.documentElement.appendChild(outline);
	}

	function removeWalkerOutline() {
		const existing = document.getElementById(WALKER_OUTLINE_ID);
		if (existing) existing.remove();
	}

	function walkerMove(payload) {
		const typeId = String((payload && payload.typeId) || '');
		const list = walkerInstances(typeId);
		if (list === null) return { ok: false, error: 'Element detection module missing.' };
		if (!list.length) {
			return { ok: false, error: 'No instances of this element type were detected on this page – there may still be some the Scanner cannot see.' };
		}
		const requested = Number.isInteger(payload.index) ? payload.index : 0;
		// Double modulo wraps any requested index, including negatives
		// (previous-from-first lands on the last instance).
		const index = ((requested % list.length) + list.length) % list.length;
		const el = list[index];
		if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'nearest' });
		let focused = false;
		if (payload.focus && walkerFocusTarget(el)) {
			try {
				el.focus({ preventScroll: true });
				focused = document.activeElement === el;
			} catch (err) { /* not focusable after all — the outline still shows it */ }
		}
		drawWalkerOutline(el);
		return {
			ok: true,
			index,
			count: list.length,
			focused,
			focusable: walkerFocusTarget(el),
			label: walkerInstanceLabel(el),
		};
	}

	// The first nodes of each rule are the ones the panel lists, so only those
	// are read; a long name is cut where the inspector cuts it.
	const ANNOUNCED_NODE_CAP = 25;
	const ANNOUNCED_NAME_CAP = 200;

	/* The element an axe target path points at, or null. Each step is a
	   selector in the current document; a step that is itself an array
	   pierces one shadow root per entry (open roots only). Every step but the
	   last must end at a frame whose document this world can read, so an
	   element inside a cross-origin frame is not resolved here. `result`, when
	   given, records a frame that could not be read and a step that matches
	   more than one element. */
	function elementForTarget(target, result) {
		let scope = document;
		let found = null;
		for (let i = 0; i < target.length; i += 1) {
			const chain = Array.isArray(target[i]) ? target[i] : [target[i]];
			let root = scope;
			found = null;
			for (let j = 0; j < chain.length; j += 1) {
				if (!root || typeof root.querySelector !== 'function') return null;
				found = root.querySelector(chain[j]);
				if (!found) return null;
				if (result && root.querySelectorAll(chain[j]).length > 1) result.ambiguous = true;
				root = found.shadowRoot;
			}
			if (i < target.length - 1) {
				scope = found.contentDocument || null;
				if (!scope) {
					if (result && found.matches('iframe, frame')) result.frameBlocked = true;
					return null;
				}
			}
		}
		return found;
	}

	/* The engine compares attribute values and class names exactly when it
	   decides that a selector is unique, but the browser ignores capitals in
	   some of them (type, lang and rel, and classes in a quirks-mode page), so
	   a target can match another element first. Only those targets take the
	   engine's full path instead: a target is part of the key that carries an
	   auditor's decision to the next scan, so a unique one never changes. */
	function replaceAmbiguousTargets(results) {
		const settle = node => {
			const ancestry = node.ancestry;
			delete node.ancestry;
			if (!Array.isArray(ancestry) || !Array.isArray(node.target)) return;
			try {
				const reading = {};
				if (elementForTarget(node.target, reading) && reading.ambiguous && elementForTarget(ancestry)) node.target = ancestry;
			} catch (err) { /* this node keeps the target the engine gave it */ }
		};
		['violations', 'incomplete'].forEach(group => {
			(results[group] || []).forEach(rule => {
				(rule.nodes || []).forEach(node => {
					settle(node);
					['any', 'all', 'none'].forEach(kind => {
						(node[kind] || []).forEach(item => (item.relatedNodes || []).forEach(settle));
					});
				});
			});
		});
	}

	/* The name stored beside a failing node's role. A table, row group, row,
	   list or list item is named only by its labels, by the rule the element
	   inspector uses, never by the text it holds. */
	function announcedName(engine, el, role) {
		const text = engine.commons.text;
		const shared = window.ScannerHelpers;
		if (!shared || shared.roleNamedFromContents(role)) {
			const whole = text.accessibleText(el);
			return typeof whole === 'string' ? whole : '';
		}
		const vNode = engine.utils.getNodeFromTree(el);
		const ask = reader => {
			try { return vNode && typeof text[reader] === 'function' ? String(text[reader](vNode) || '') : ''; } catch (err) { return ''; }
		};
		return shared.structuralName({
			labelledby: ask('arialabelledbyText'),
			ariaLabel: el.getAttribute('aria-label'),
			native: ask('nativeTextAlternative'),
			title: el.getAttribute('title'),
		});
	}

	/* Role and accessible name of the failing nodes, stored on each node as
	   `announced` for the panel's element rows. The engine's naming needs its
	   virtual tree, which axe.run has already cleared, so one tree is built per
	   document read and cleared again; where a tree already stands (setup
	   throws) nothing is stored. A node that cannot be resolved, or whose
	   element has no role, is left as axe gave it, and no failure here reaches
	   the scan. */
	function annotateAnnouncedNodes(results) {
		const engine = window.axe;
		if (!engine || !engine.commons || !engine.commons.aria || !engine.commons.text || typeof engine.setup !== 'function') return;
		const byDocument = new Map();
		['violations', 'incomplete'].forEach(group => {
			(results[group] || []).forEach(rule => {
				(rule.nodes || []).slice(0, ANNOUNCED_NODE_CAP).forEach(node => {
					try {
						const target = Array.isArray(node.target) ? node.target : [node.target];
						const el = elementForTarget(target);
						if (!el) return;
						// A page that changed during the run can make the selector
						// match another element; its role and name would then sit
						// beside the wrong markup, so a different tag stores nothing.
						const tag = /^<([a-z][\w:-]*)/i.exec(String(node.html || '').trim());
						if (tag && tag[1].toLowerCase() !== String(el.localName || '').toLowerCase()) return;
						if (!byDocument.has(el.ownerDocument)) byDocument.set(el.ownerDocument, []);
						byDocument.get(el.ownerDocument).push({ node, el });
					} catch (err) { /* this node is stored without `announced` */ }
				});
			});
		});
		byDocument.forEach((entries, doc) => {
			try {
				engine.setup(doc.documentElement);
			} catch (err) {
				return;
			}
			try {
				entries.forEach(({ node, el }) => {
					try {
						const role = String(engine.commons.aria.getRole(el) || '').trim().toLowerCase();
						if (!role) return;
						const name = announcedName(engine, el, role).replace(/\s+/g, ' ').trim().slice(0, ANNOUNCED_NAME_CAP);
						node.announced = { role, name };
					} catch (err) { /* this node is stored without `announced` */ }
				});
			} finally {
				try { engine.teardown(); } catch (err) { /* nothing left to release */ }
			}
		});
	}

	function runAxe(message) {
		if (typeof window.axe === 'undefined') {
			return Promise.resolve({ ok: false, error: 'axe-core is not available on this page.' });
		}
		// The Scanner's own surfaces are never scan subjects: the capture
		// overlay, the on-page heads-up card and the
		// element-walker outline are excluded so a scan can never flag the
		// tool itself.
		// Curated extra rules (shared/axe-rules.js) join the run beyond axe's
		// defaults; their violations are demoted to needs-review downstream.
		// An older cached content script without the module degrades to the
		// default rule set rather than failing the scan.
		const extraRules = (typeof window.ScannerAxeRules !== 'undefined' && window.ScannerAxeRules.runRulesConfig)
			? window.ScannerAxeRules.runRulesConfig()
			: {};
		// axe's frame messenger is same-origin-only by default; cross-origin
		// iframes need the origin gate opened on BOTH sides (the worker
		// configures the injected frame engines the same way). The engines
		// live in the extension's isolated world, so page scripts cannot
		// reach them — the residual risk is a hostile page fabricating axe
		// protocol messages about ITS OWN scan, which it could distort
		// anyway; results are auditor-reviewed evidence, never auto-judged.
		try { window.axe.configure({ allowedOrigins: ['<unsafe_all_origins>'] }); } catch (err) { /* older engine — same-origin frames still work */ }
		const ownExcludes = new Set([`#${OVERLAY_ID}`, '#__a11y-scanner-card', '#__a11y-scanner-card-notice', `#${WALKER_OUTLINE_ID}`]);
		document.querySelectorAll('[id^="__a11y-scanner"]').forEach(el => {
			if (el.id) ownExcludes.add(`#${typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(el.id) : el.id}`);
		});
		const context = { exclude: Array.from(ownExcludes, selector => [selector]) };
		let stateReading;
		function scan(iframes) {
			stateReading = axeTimeStateReading(!(message && message.recordBase === false));
			return window.axe.run(context, {
				resultTypes: ['violations', 'incomplete'],
				reporter: 'v1',
				rules: extraRules,
				ancestry: true,
				iframes,
			});
		}
		return scan(true).catch(async err => {
			if (!/^(?:Axe in frame timed out|No response from frame)(?:$|:)/i.test(String(err && err.message || err))) throw err;
			const results = await scan(false);
			// axe normally lists the skipped frames. A frame may have gone
			// away during the timeout, leaving no target for that check.
			if (!results.incomplete.some(rule => rule.id === 'frame-tested')) {
				results.incomplete.push({
					id: 'frame-tested', tags: [], help: 'The Scanner skipped frames on this page. Check their contents separately.',
					nodes: [{ target: ['html'] }],
				});
			}
			return results;
		}).then(results => {
			replaceAmbiguousTargets(results);
			try { annotateAnnouncedNodes(results); } catch (err) { /* the rows keep their selector and markup */ }
			return results;
		}).then(results => ({
			ok: true,
			results: {
				url: results.url,
				testEngine: results.testEngine,
				timestamp: results.timestamp,
				violations: results.violations,
				incomplete: results.incomplete,
			},
			pageTitle: document.title || '',
			stateReading,
		})).catch(err => ({ ok: false, error: String(err && err.message || err) }));
	}

	// The rendered size of one element, for the alt-text checks' size
	// buckets. The detectors read no layout themselves, so the one caller
	// that can read it hands the reading in. Read-only.
	function renderedSizeOf(el) {
		const rect = el.getBoundingClientRect();
		return { width: rect.width, height: rect.height };
	}

	// Lays one rgb()/rgba() colour over an opaque one, as three channels.
	function colourOver(css, alpha, under) {
		const channels = css.match(/[\d.]+/g).slice(0, 3).map(Number);
		return channels.map((channel, at) => channel * alpha + under[at] * (1 - alpha));
	}

	/* The plain colour painted behind an element's text, as three channels, or
	   null where the styles alone cannot say: an image or gradient, a colour
	   that cannot be read, or an element lifted out of the flow before anything
	   opaque is found, which can sit over any other part of the page. */
	function plainBackgroundOf(el) {
		const layers = [];
		let node = el;
		let base = null;
		while (node && node.nodeType === 1) {
			const style = window.getComputedStyle(node);
			if (style.backgroundImage && style.backgroundImage !== 'none') return null;
			const colour = readableColour(style.backgroundColor);
			const alpha = colour.css ? computedAlpha(colour.css) : null;
			if (alpha === null) return null;
			if (alpha === 1) { base = colourOver(colour.css, 1, [0, 0, 0]); break; }
			if (alpha > 0) layers.push([colour.css, alpha]);
			if (style.position === 'absolute' || style.position === 'fixed') return null;
			node = node.parentElement;
		}
		if (!base) {
			// The browser's own page colour is white unless the page asks for a
			// dark scheme.
			if (/dark/.test(window.getComputedStyle(document.documentElement).colorScheme || '')) return null;
			base = [255, 255, 255];
		}
		return layers.reduceRight((under, layer) => colourOver(layer[0], layer[1], under), base);
	}

	/* The contrast of an empty field's placeholder, for check-detect, which
	   reads no computed style itself. A placeholder's own opacity and a
	   translucent colour both blend it into the field, so they count towards
	   the ratio. Null means it is not drawn or cannot be measured from the
	   styles. Read-only. */
	function placeholderPaintOf(el) {
		const style = window.getComputedStyle(el);
		if (!hasVisibleBox(el) || style.visibility !== 'visible') return null;
		if (contrastLayerReason(el, style)) return null;
		const text = window.getComputedStyle(el, '::placeholder');
		if (text.display === 'none' || text.visibility !== 'visible') return null;
		if (text.textShadow && text.textShadow !== 'none') return null;
		if (parseFloat(text.webkitTextStrokeWidth || '0') > 0) return null;
		if (text.filter && text.filter !== 'none') return null;
		if ((text.backgroundImage && text.backgroundImage !== 'none')
			|| computedAlpha(readableColour(text.backgroundColor).css) !== 0) return null;
		const fontSizePx = parseFloat(text.fontSize) || 0;
		const colour = readableColour(text.webkitTextFillColor || text.color);
		if (!colour.css || !fontSizePx) return null;
		const alpha = computedAlpha(colour.css) * parseFloat(text.opacity);
		// Hidden until the field takes focus, as a floating label's hint is.
		if (!(alpha > 0)) return null;
		const behind = plainBackgroundOf(el);
		if (!behind) return null;
		const hex = channels => '#' + channels.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
		return {
			ratio: ScannerPalette.contrastRatio(hex(colourOver(colour.css, alpha, behind)), hex(behind)),
			fontSizePx,
			fontWeight: parseFontWeight(text.fontWeight),
		};
	}

	function detectElements() {
		if (typeof window.ScannerElementDetect === 'undefined') {
			return { ok: false, error: 'Element detection module missing.' };
		}
		try {
			const elements = window.ScannerElementDetect.detectPageElements(document);
			// Content-authoring signals (advisory — see shared/authoring-detect.js)
			// ride the same message: both run against the same document at scan
			// time, so there is no reason for a second round trip. A missing
			// module (older cached content script) degrades to no signals rather
			// than failing the whole detection response.
			let authoringSignals = [];
			if (typeof window.ScannerAuthoringDetect !== 'undefined') {
				try { authoringSignals = window.ScannerAuthoringDetect.detectAuthoringSignals(document); } catch (err) { /* advisory only */ }
			}
			// Cheap "manual checks suggested" pseudo-rules (generic link text,
			// CAPTCHA, paste-blocking, placeholder contrast, alt-text wording): same missing-module
			// guard as ScannerAuthoringDetect above, so an older cached content
			// script degrades to no pseudo-rules rather than failing detection.
			const manualCheckRules = (typeof window.ScannerCheckDetect !== 'undefined' && window.ScannerCheckDetect.detectManualCheckRules)
				? window.ScannerCheckDetect.detectManualCheckRules(document, { sizeOf: renderedSizeOf, placeholderPaintOf })
				: [];
			// Cross-sample consistency snapshot: titles, nav
			// sequences, help links and link destinations, compared across the
			// sample by the site-wide consistency step. Same missing-module
			// guard as the detectors above.
			let consistency = null;
			if (typeof window.ScannerConsistency !== 'undefined' && window.ScannerConsistency.collectConsistencyRecord) {
				try { consistency = window.ScannerConsistency.collectConsistencyRecord(document); } catch (err) { /* advisory only */ }
			}
			return { ok: true, elements, authoringSignals, manualCheckRules, consistency };
		} catch (err) {
			return { ok: false, error: String(err && err.message || err) };
		}
	}

	// ---- Page-state watcher ----
	// Read-only instrumentation: it reports every open page state (overlays
	// such as dialogs, menus, pop-ups and listboxes, and in-place states
	// such as expanded sections, selected tabs, form errors and messages)
	// to the worker as one full open set, so the panel can offer to scan
	// them. No focus moves, no DOM writes, and it must never throw into the
	// page. Structural candidate finding is pure and lives in
	// shared/state-scan.js; visibility and the large fixed-overlay heuristic
	// live here because only the content script can read layout.

	const STATE_WATCH_DEBOUNCE_MS = 500;
	// A page that never stops changing still gets one evaluation this often.
	const STATE_WATCH_MAX_WAIT_MS = 1500;
	// On a large page that never stops changing, the wait grows to this many
	// times the length of the last evaluation, up to the limit below, so the
	// watcher never takes a noticeable share of the page's own time.
	const STATE_WATCH_COST_FACTOR = 20;
	const STATE_WATCH_SLOWEST_WAIT_MS = 6000;
	// Minimum share of the viewport a fixed overlay must cover to count as
	// an overlay state without any dialog or menu semantics.
	const STATE_OVERLAY_MIN_VIEWPORT_SHARE = 0.5;
	// Open shadow roots searched and observed, at most; a page built from
	// thousands of components keeps the watcher cheap.
	const STATE_SHADOW_ROOT_CAP = 50;
	const STATE_ATTRIBUTE_FILTER = ['open', 'aria-modal', 'role', 'style', 'class', 'hidden', 'aria-hidden', 'inert',
		'aria-expanded', 'aria-selected', 'aria-invalid', 'popover'];
	// The watcher must never report the tool's own surfaces as page states,
	// and mutations inside them must not wake the evaluator. The id-prefix
	// rule in shared/dom-identity.js is the one answer, so a new overlay is
	// excluded the moment it is added rather than when a list is remembered.
	const isScannerOwnNode = window.ScannerDomIdentity.isScannerOwn;

	// Mirrors ScannerSamplePlan.stripFragment (WorkbenchPageIdentity.withoutAnchor),
	// which is not part of the scan bundle, so the rule is restated here: an
	// anchor never denotes a different page, and an app screen (#/…, #!…) does.
	function statePageKey() {
		const href = String(location.href || '').trim();
		const at = href.indexOf('#');
		const fragment = at < 0 ? '' : href.slice(at);
		return href.split('#')[0] + (/^#!/.test(fragment) || /^#\//.test(fragment) ? fragment : '');
	}

	// One watcher per page at most: observers, the debounce timer, the ids
	// open when the watch started (never offered, forgotten once closed),
	// and the last open set sent to the worker.
	let stateWatcher = null;
	// The open ids and page fingerprint read when the last page scan ran,
	// kept apart from the watcher so a re-arm still knows them.
	let stateScanBase = null;

	function composedParent(node) {
		if (!node) return null;
		if (node.parentElement) return node.parentElement;
		const parent = node.parentNode;
		return parent && parent.nodeType === 11 && parent.host ? parent.host : null;
	}

	// True when the element or an ancestor (across shadow hosts) takes it
	// out of what a person perceives: inert, aria-hidden, fully transparent
	// or not rendered. The cache holds one answer per element for one
	// evaluation, so a long list of controls walks each ancestor once.
	function stateHiddenByAncestry(el, cache) {
		if (!el || el.nodeType !== 1) return false;
		if (cache.has(el)) return cache.get(el);
		let hidden = false;
		if (el.hasAttribute('inert') || el.getAttribute('aria-hidden') === 'true') {
			hidden = true;
		} else {
			try {
				const style = window.getComputedStyle(el);
				hidden = style.display === 'none' || style.opacity === '0';
			} catch (err) {
				hidden = false;
			}
		}
		if (!hidden) hidden = stateHiddenByAncestry(composedParent(el), cache);
		cache.set(el, hidden);
		return hidden;
	}

	// A page getter that throws counts the element as not visible, so one
	// hostile element never stops the rest of the page being read.
	function stateVisibleOnPage(el, cache) {
		try {
			if (!el || !el.getBoundingClientRect) return false;
			const r = el.getBoundingClientRect();
			if (!(r.width > 0 && r.height > 0)) return false;
			if (window.getComputedStyle(el).visibility === 'hidden') return false;
			return !stateHiddenByAncestry(el, cache || new Map());
		} catch (err) {
			return false;
		}
	}

	// The document and its open shadow roots, outermost first, capped.
	// Shadow roots hosted by the Scanner's own surfaces are skipped.
	function stateRoots() {
		const roots = [document];
		for (let i = 0; i < roots.length && roots.length <= STATE_SHADOW_ROOT_CAP; i += 1) {
			let all;
			try {
				all = roots[i].querySelectorAll('*');
			} catch (err) {
				continue;
			}
			for (let j = 0; j < all.length && roots.length <= STATE_SHADOW_ROOT_CAP; j += 1) {
				try {
					const host = all[j];
					if (host.shadowRoot && !isScannerOwnNode(host)) roots.push(host.shadowRoot);
				} catch (err) { /* a hostile host costs only its own root */ }
			}
		}
		return roots;
	}

	// The large fixed-overlay heuristic: a fixed-position element covering
	// at least half the viewport is an overlay even without dialog or menu
	// semantics (cookie walls, custom modals). Only direct-ish children of
	// body (depth ≤ 2) are considered, to keep the sweep cheap.
	function fixedOverlayCandidates(kind, cache) {
		const found = [];
		const body = document.body;
		if (!body) return found;
		const viewportArea = window.innerWidth * window.innerHeight;
		if (!(viewportArea > 0)) return found;
		const shallow = [];
		Array.prototype.forEach.call(body.children, child => {
			shallow.push(child);
			Array.prototype.forEach.call(child.children, grandchild => shallow.push(grandchild));
		});
		shallow.forEach(el => {
			try {
				if (isScannerOwnNode(el)) return;
				const style = window.getComputedStyle(el);
				if (style.position !== 'fixed' || style.visibility === 'hidden') return;
				if (stateHiddenByAncestry(el, cache || new Map())) return;
				const r = el.getBoundingClientRect();
				// The visible box is the part of the rect inside the viewport.
				const width = Math.min(r.right, window.innerWidth) - Math.max(r.left, 0);
				const height = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
				if (width <= 0 || height <= 0) return;
				if (width * height >= viewportArea * STATE_OVERLAY_MIN_VIEWPORT_SHARE) {
					found.push({ el, kind, role: '', trigger: null });
				}
			} catch (err) { /* one hostile element never stops the sweep */ }
		});
		return found;
	}

	/* Read the page's open states and closed state controls now. Returns
	   null when the shared module is missing (older bundle), else
	   { states: [{ el, id, signature, kind, name, trigger }],
	     hints: summary }. While any structural overlay is visible, fixed
	   overlays are its furniture (backdrops, wrappers) and are not reported;
	   reporting them too would let a nameless overlay outbid the named one. */
	function readPageStates(lastExpanded) {
		const api = window.ScannerStateScan;
		if (typeof api === 'undefined') return null;
		const cache = new Map();
		const options = { lastExpanded: lastExpanded || null };
		const overlays = [];
		const inPlace = [];
		const hints = [];
		const seen = new Set();
		const keep = (list, candidate) => {
			if (seen.has(candidate.el) || !stateVisibleOnPage(candidate.el, cache)) return;
			seen.add(candidate.el);
			list.push(candidate);
		};
		// Each root is read on its own, so a root that throws costs only
		// its own states.
		const each = (list, fn) => list.forEach(item => {
			try { fn(item); } catch (err) { /* skip this one */ }
		});
		each(stateRoots(), root => {
			each(api.findStateCandidates(root, isScannerOwnNode, options), candidate => keep(overlays, candidate));
			each(api.findInPlaceStates(root, isScannerOwnNode, options), candidate => keep(inPlace, candidate));
			each(api.findStateHints(root, isScannerOwnNode), hint => {
				if (stateVisibleOnPage(hint.el, cache)) hints.push(hint);
			});
		});
		if (!overlays.length) fixedOverlayCandidates('overlay', cache).forEach(candidate => keep(overlays, candidate));
		const described = api.describeStates(overlays.concat(inPlace), document);
		const anchored = hints.map((hint, index) => (index < api.HINT_CAP
			? { kind: hint.kind, name: hint.name, anchor: api.stableAnchor(hint.el) }
			: { kind: hint.kind, name: '' }));
		return { states: described, hints: api.summariseHints(anchored) };
	}

	// The open set in the form the worker stores: plain data, no elements.
	function openStateRecords(states, baseline) {
		return states.map(state => ({
			id: state.id,
			signature: state.signature,
			kind: state.kind,
			name: state.name,
			trigger: state.trigger,
			presentAtArm: !!(baseline && baseline.has(state.id)),
		}));
	}

	// A short digest of what the page shows: element and text counts
	// outside the Scanner's own surfaces, expanded, selected and invalid
	// controls, the open state ids and the address. Equal fingerprints mean
	// nothing a person would call a different state has changed.
	function pageFingerprint(openIds) {
		let elements = 0;
		let textLength = 0;
		try {
			const body = document.body;
			if (body) {
				body.querySelectorAll('*').forEach(el => {
					if (!isScannerOwnNode(el)) elements += 1;
				});
				Array.prototype.forEach.call(body.childNodes, node => {
					if (!isScannerOwnNode(node)) textLength += String(node.textContent || '').replace(/\s+/g, '').length;
				});
			}
		} catch (err) { /* a partial reading still fingerprints */ }
		const count = selector => {
			try {
				return document.querySelectorAll(selector).length;
			} catch (err) {
				return 0;
			}
		};
		const parts = [
			elements,
			textLength,
			count('[aria-expanded="true"]'),
			count('[aria-selected="true"]'),
			count('[aria-invalid="true"]'),
			(openIds || []).slice().sort().join(','),
			statePageKey(),
		];
		return window.ScannerStateScan.digest(parts.join('\u0001'));
	}

	// The worker may be asleep when a state appears; a lost notification
	// is repaired by the next change or the panel's re-arm, so failures are
	// swallowed (the helpers.js broadcast idiom).
	function sendStateMessage(message) {
		try {
			const result = chrome.runtime.sendMessage(message);
			if (result && typeof result.catch === 'function') result.catch(() => { /* worker asleep */ });
		} catch (err) { /* extension reloading */ }
	}

	function evaluatePageStates(force) {
		const watcher = stateWatcher;
		if (!watcher) return;
		try {
			const pageKey = statePageKey();
			if (pageKey !== watcher.pageKey) {
				// The page moved without a load (a single-page route
				// change): nothing open belongs to the new address.
				sendStateMessage({ type: 'scanner:states-changed', pageKey: watcher.pageKey, open: [], hints: null, stopped: true });
				stopStateWatch();
				return;
			}
			observeStateRoots(watcher);
			const read = readPageStates(watcher.lastExpanded);
			if (!read) return;
			const openIds = new Set(read.states.map(state => state.id));
			// States open at arm time count as part of the page scan only
			// until they close; reopening one is a new state.
			Array.from(watcher.baseline).forEach(id => {
				if (!openIds.has(id)) watcher.baseline.delete(id);
			});
			const open = openStateRecords(read.states, watcher.baseline);
			const serial = JSON.stringify({ open, hints: read.hints });
			if (!force && serial === watcher.lastSent) return;
			watcher.lastSent = serial;
			sendStateMessage({ type: 'scanner:states-changed', pageKey, open, hints: read.hints });
		} catch (err) { /* the watcher must never throw into the page */ }
	}

	function mutationIsOwn(record) {
		if (isScannerOwnNode(record.target)) return true;
		if (record.type === 'childList') {
			const nodes = [];
			Array.prototype.push.apply(nodes, record.addedNodes);
			Array.prototype.push.apply(nodes, record.removedNodes);
			return nodes.length > 0 && nodes.every(isScannerOwnNode);
		}
		return false;
	}

	// Debounced with a ceiling: a burst of changes waits for quiet, but
	// never longer than the maximum wait from its first change.
	function scheduleStateEvaluation(watcher) {
		if (stateWatcher !== watcher) return;
		const now = Date.now();
		if (!watcher.burstStartedAt) watcher.burstStartedAt = now;
		if (watcher.timer) clearTimeout(watcher.timer);
		const maxWait = Math.max(STATE_WATCH_MAX_WAIT_MS,
			Math.min(STATE_WATCH_SLOWEST_WAIT_MS, (watcher.lastCostMs || 0) * STATE_WATCH_COST_FACTOR));
		const delay = Math.max(0, Math.min(STATE_WATCH_DEBOUNCE_MS, watcher.burstStartedAt + maxWait - now));
		watcher.timer = setTimeout(() => {
			watcher.timer = null;
			watcher.burstStartedAt = 0;
			const startedAt = performance.now();
			evaluatePageStates(false);
			watcher.lastCostMs = performance.now() - startedAt;
		}, delay);
	}

	function stateMutations(watcher, records) {
		try {
			let relevant = false;
			records.forEach(record => {
				if (mutationIsOwn(record)) return;
				relevant = true;
				if (record.type === 'attributes' && record.attributeName === 'aria-expanded'
					&& record.target.getAttribute && record.target.getAttribute('aria-expanded') === 'true') {
					watcher.lastExpanded = record.target;
				}
			});
			if (relevant) scheduleStateEvaluation(watcher);
		} catch (err) { /* the watcher must never throw into the page */ }
	}

	// One observer and one toggle listener per root: toggle events do not
	// cross a shadow boundary, and popovers and details elements change
	// state through them without any attribute the observer would see.
	// A root that left the page (its host removed) is no longer among the
	// roots read, so its observer and listener are dropped on each pass:
	// roots a page adds later then fit under the cap, and a removed
	// component is never held in memory.
	function forgetStateRoot(watcher, root) {
		const entry = watcher.roots.get(root);
		watcher.roots.delete(root);
		if (!entry) return;
		try { entry.observer.disconnect(); } catch (err) { /* already gone */ }
		try { root.removeEventListener('toggle', entry.onToggle, true); } catch (err) { /* already gone */ }
	}

	function observeStateRoots(watcher) {
		const current = stateRoots();
		const live = new Set(current);
		Array.from(watcher.roots.keys()).forEach(root => {
			if (!live.has(root)) forgetStateRoot(watcher, root);
		});
		current.forEach(root => {
			if (watcher.roots.has(root)) return;
			const observer = new MutationObserver(records => stateMutations(watcher, records));
			const target = root === document ? document.documentElement : root;
			try {
				observer.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: STATE_ATTRIBUTE_FILTER });
			} catch (err) {
				return;
			}
			const onToggle = event => {
				if (!isScannerOwnNode(event.target)) scheduleStateEvaluation(watcher);
			};
			try { root.addEventListener('toggle', onToggle, true); } catch (err) { /* older engine */ }
			watcher.roots.set(root, { observer, onToggle });
		});
	}

	function stopStateWatch() {
		const watcher = stateWatcher;
		if (!watcher) return;
		stateWatcher = null;
		watcher.roots.forEach((entry, root) => {
			try { entry.observer.disconnect(); } catch (err) { /* already gone */ }
			try { root.removeEventListener('toggle', entry.onToggle, true); } catch (err) { /* already gone */ }
		});
		try { window.removeEventListener('popstate', watcher.onRoute); } catch (err) { /* already gone */ }
		try { window.removeEventListener('hashchange', watcher.onRoute); } catch (err) { /* already gone */ }
		if (watcher.timer) clearTimeout(watcher.timer);
	}

	// A watch lasts until the page unloads, the address changes or the next
	// watch call replaces it. The open set is sent at once, so the worker
	// always holds the current one after arming.
	/* Arm the watcher. Only an arm that follows a page scan marks what is
	   open now as present at arm (its content was in that scan); any other
	   arm (`baseline: false`) marks nothing, and leaves a watcher already
	   running for this address in place so its baseline survives. */
	function startStateWatch(options) {
		const withBaseline = !(options && options.baseline === false);
		if (!withBaseline && stateWatcher && stateWatcher.pageKey === statePageKey()) {
			evaluatePageStates(true);
			return { ok: true, pageKey: stateWatcher.pageKey };
		}
		const read = readPageStates(null);
		if (!read) return { ok: false, error: 'unavailable' };
		stopStateWatch();
		const watcher = {
			pageKey: statePageKey(),
			baseline: new Set(withBaseline ? read.states.map(state => state.id) : []),
			lastSent: '',
			lastExpanded: null,
			timer: null,
			burstStartedAt: 0,
			roots: new Map(),
			onRoute: null,
		};
		watcher.onRoute = () => scheduleStateEvaluation(watcher);
		stateWatcher = watcher;
		try {
			observeStateRoots(watcher);
			window.addEventListener('popstate', watcher.onRoute);
			window.addEventListener('hashchange', watcher.onRoute);
		} catch (err) {
			stopStateWatch();
			return { ok: false, error: String(err && err.message || err) };
		}
		evaluatePageStates(true);
		return { ok: true, pageKey: watcher.pageKey };
	}

	// The open states now, as plain records, marking those open since the
	// watch started.
	function stateSnapshot() {
		const read = readPageStates(stateWatcher ? stateWatcher.lastExpanded : null);
		if (!read) return { ok: false, error: 'unavailable' };
		return { ok: true, states: openStateRecords(read.states, stateWatcher ? stateWatcher.baseline : null) };
	}

	/* One-shot reading for a state scan or a manual scan: the open set, the
	   hints, the page fingerprint and whether the fingerprint differs from
	   the one read at the last page scan of this address (null when no page
	   scan has been read here). */
	function stateProbe() {
		try {
			const read = readPageStates(stateWatcher ? stateWatcher.lastExpanded : null);
			if (!read) return { ok: false, error: 'unavailable' };
			const pageKey = statePageKey();
			const open = openStateRecords(read.states, stateWatcher ? stateWatcher.baseline : null);
			const fingerprint = pageFingerprint(open.map(state => state.id));
			const base = stateScanBase && stateScanBase.pageKey === pageKey ? stateScanBase : null;
			return {
				ok: true,
				pageKey,
				armed: !!(stateWatcher && stateWatcher.pageKey === pageKey),
				open,
				hints: read.hints,
				fingerprint,
				changedSinceArm: base ? base.fingerprint !== fingerprint : null,
			};
		} catch (err) {
			return { ok: false, error: String(err && err.message || err) };
		}
	}

	// Read when axe runs: the open ids and the fingerprint. A page scan
	// records them as the base the next state scan is compared with; a
	// state scan leaves the base alone.
	function axeTimeStateReading(recordBase) {
		try {
			if (typeof window.ScannerStateScan === 'undefined') return null;
			const read = readPageStates(stateWatcher ? stateWatcher.lastExpanded : null);
			const openStates = read ? read.states.map(state => state.id) : [];
			const fingerprint = pageFingerprint(openStates);
			if (recordBase) stateScanBase = { pageKey: statePageKey(), fingerprint, openStates };
			return { openStates, fingerprint };
		} catch (err) {
			return null;
		}
	}

	// ---- 320 px reflow metrics (read-only one-shot query) ----
	// One honest read of the current layout for the automated reflow scan
	// (WCAG 1.4.10). The worker owns the window resizing and the
	// before/after diff; this side only measures the state it is in.
	function reflowMetrics() {
		if (typeof window.ScannerReflowScan === 'undefined') return { ok: false, error: 'unavailable' };
		try {
			return { ok: true, metrics: window.ScannerReflowScan.collectReflowMetrics(document, window) };
		} catch (err) {
			return { ok: false, error: String(err && err.message || err) };
		}
	}

	// ---- 200% text (WCAG 1.4.4) ----
	// Apply reads the page at 100% and doubles every font size; measure
	// reads it again once the worker has let layout settle and returns the
	// diff; restore takes the sheet and markers off and puts the scroll
	// back. The elements read at 100% are held here between apply and
	// measure, so both reads describe the same elements.
	const TEXT_RESIZE_WATCHDOG_MS = 60000;
	let textResizeRun = null;
	let textResizeGuard = null;

	function onTextResizePageHide() {
		textResizeRestore(null);
	}

	function clearTextResizeWatchdog() {
		if (textResizeGuard !== null) {
			clearTimeout(textResizeGuard);
			textResizeGuard = null;
		}
		window.removeEventListener('pagehide', onTextResizePageHide);
	}

	function armTextResizeWatchdog() {
		clearTextResizeWatchdog();
		window.addEventListener('pagehide', onTextResizePageHide, { once: true });
		// Guard against an orphaned resize stylesheet if the worker or panel
		// disconnects mid-measurement without sending a restore command.
		textResizeGuard = setTimeout(() => {
			textResizeRestore(textResizeRun ? textResizeRun.scroll : null);
		}, TEXT_RESIZE_WATCHDOG_MS);
	}

	function textResizeApply() {
		const T = window.ScannerTextResize;
		if (typeof T === 'undefined') return { ok: false, error: 'unavailable' };
		try {
			const found = T.textElements(document);
			const before = T.collectTextBoxes(document, window, found.elements);
			before.capped = found.capped;
			const scroll = { x: window.scrollX, y: window.scrollY };
			T.applyTextResize(document, window);
			textResizeRun = { elements: found.elements, before, scroll };
			armTextResizeWatchdog();
			return { ok: true, scroll };
		} catch (err) {
			textResizeRestore(null);
			return { ok: false, error: String(err && err.message || err) };
		}
	}

	function textResizeMeasure() {
		const T = window.ScannerTextResize;
		const run = textResizeRun;
		if (typeof T === 'undefined' || !run || !document.getElementById(T.STYLE_ID)) return { ok: false, error: 'not-applied' };
		armTextResizeWatchdog();
		try {
			const after = T.collectTextBoxes(document, window, run.elements);
			const diff = T.diffTextResize(run.before, after, index => T.describeElement(run.elements[index]));
			return { ok: true, diff };
		} catch (err) {
			return { ok: false, error: String(err && err.message || err) };
		}
	}

	function textResizeRestore(scroll) {
		clearTextResizeWatchdog();
		textResizeRun = null;
		if (typeof window.ScannerTextResize !== 'undefined') window.ScannerTextResize.removeTextResize(document);
		if (scroll && Number.isFinite(scroll.x) && Number.isFinite(scroll.y)) {
			window.scrollTo({ left: scroll.x, top: scroll.y, behavior: 'instant' });
		}
		return { ok: true };
	}

	// ---- Content-style readability read (read-only one-shot query) ----
	// Advisory detection of the report's readability checks (italics,
	// continuous capitals, underlined non-links, small text, in-text links
	// without underlines). The rules carry no WCAG tags, so downstream they
	// normalise as advisory and can only ever export as manual-check
	// pointers – never as findings. Styles only: text drawn inside images
	// cannot be detected, so the auditor still checks the page by eye.
	/* The page context the page-reading AI second opinions need, gathered on
	   request only: the links a deterministic rule already flagged, the
	   passages of text with no language of their own, the validation messages
	   showing right now, the sentences that may lean on a sense, and the
	   shape of each table. One read answers every one of them, so the page is
	   touched once however many features the auditor runs. Read-only —
	   nothing is drawn, focused or announced. */
	function aiPageContext() {
		if (typeof window.ScannerAiPageContext === 'undefined') return { ok: false, error: 'unavailable' };
		try {
			const language = window.ScannerAiPageContext.collectLanguageRuns(document);
			return {
				ok: true,
				links: window.ScannerAiPageContext.collectLinkContexts(document),
				declaredLanguage: language.declaredLanguage,
				runs: language.runs,
				mainTextSample: language.mainTextSample,
				errorMessages: window.ScannerAiPageContext.collectErrorMessages(document),
				sentences: window.ScannerAiPageContext.collectSensorySentences(document),
				tables: window.ScannerAiPageContext.collectTables(document),
				// Guarded like the detectors above: a cached older module
				// degrades to no images rather than failing the whole read.
				images: typeof window.ScannerAiPageContext.collectImageContexts === 'function'
					? window.ScannerAiPageContext.collectImageContexts(document, { sizeOf: renderedSizeOf })
					: [],
			};
		} catch (err) {
			return { ok: false, error: String(err && err.message || err) };
		}
	}

	/* The images for the alt-text image reading: every image the alt-text
	   records hold, each with its address and sizes for the worker's own
	   use, and the page's declared language. Read-only. */
	function aiImageContexts() {
		if (typeof window.ScannerAiPageContext === 'undefined' || typeof window.ScannerAiPageContext.collectImageContexts !== 'function') {
			return { ok: false, error: 'unavailable' };
		}
		try {
			return {
				ok: true,
				images: window.ScannerAiPageContext.collectImageContexts(document, { sizeOf: renderedSizeOf, withAddress: true, everyImage: true }),
				declaredLanguage: String(document.documentElement.getAttribute('lang') || '').trim(),
			};
		} catch (err) {
			return { ok: false, error: String(err && err.message || err) };
		}
	}

	/* One image brought into view for a capture of the tab, with no outline
	   or card drawn: its rectangle within the viewport, and whether part of
	   it lies outside. */
	async function aiLocateImage(payload) {
		// A staged overlay stays the auditor's: it leaves the picture and
		// comes back on scanner:staged-reveal, or by itself if that never comes.
		if (staged) {
			const keep = staged.drawn.container;
			document.querySelectorAll(`#${OVERLAY_ID}`).forEach(node => { if (node !== keep) node.remove(); });
			concealStaged();
		} else {
			removeOverlay();
		}
		removeWalkerOutline();
		const target = findElement(payload && payload.selector);
		if (!target) return { ok: false, error: 'missing' };
		if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'center', inline: 'center' });
		await waitForPaint();
		const box = target.getBoundingClientRect();
		const width = window.innerWidth;
		const height = window.innerHeight;
		const x = Math.max(0, box.left);
		const y = Math.max(0, box.top);
		const right = Math.min(width, box.right);
		const bottom = Math.min(height, box.bottom);
		if (right - x < 1 || bottom - y < 1) return { ok: false, error: 'off-screen' };
		return {
			ok: true,
			rect: { x, y, width: right - x, height: bottom - y },
			partial: box.left < 0 || box.top < 0 || box.right > width || box.bottom > height,
			dpr: window.devicePixelRatio || 1,
			viewport: { width, height },
		};
	}

	function contentStyleRules() {
		if (typeof window.ScannerContentStyle === 'undefined') return { ok: false, error: 'unavailable' };
		try {
			return {
				ok: true,
				manualCheckRules: window.ScannerContentStyle.manualCheckRulesFor(
					window.ScannerContentStyle.collectContentStyle(document, window)
				),
			};
		} catch (err) {
			return { ok: false, error: String(err && err.message || err) };
		}
	}

	// ---- Dialog focus check (read-only one-shot query) ----
	// The dialog helper's evidence read: which dialog/menu is open, where
	// keyboard focus is, and whether recorded tab stops sit inside it. Zero
	// DOM writes, zero focus moves, and it must never throw into the page —
	// detection proposes, the auditor disposes.

	// Compact tag#id / tag.class selector path. The capture pipeline's full
	// cssPath helper lives in the separately injected helper bundle
	// (content/helpers.js), which the scan bundle does not load, so the
	// dialog check builds its own short path — evidence-grade context, not
	// guaranteed unique. The walker's code-only listing captions its snippets
	// with it too; nothing resolves it back to an element.
	function dialogSelectorFor(el) {
		const escapeToken = token => {
			try {
				return (window.CSS && typeof window.CSS.escape === 'function') ? window.CSS.escape(token) : token;
			} catch (err) {
				return token;
			}
		};
		const parts = [];
		let node = el;
		while (node && node.nodeType === 1 && node !== document.documentElement && parts.length < 5) {
			const tag = String(node.tagName || '').toLowerCase();
			const id = ((node.getAttribute && node.getAttribute('id')) || '').trim();
			if (id) {
				parts.unshift(`${tag}#${escapeToken(id)}`);
				break;
			}
			const classToken = ((node.getAttribute && node.getAttribute('class')) || '').trim().split(/\s+/)[0] || '';
			parts.unshift(classToken ? `${tag}.${escapeToken(classToken)}` : tag);
			node = node.parentElement;
		}
		return parts.join(' > ');
	}

	// The element's opening tag only, capped at 200 characters like the
	// existing element snippets — enough to identify it, never its content.
	function dialogHtmlSnippet(el) {
		const html = String(el.outerHTML || '');
		const end = html.indexOf('>');
		const opening = end === -1 ? html : html.slice(0, end + 1);
		return opening.length > 200 ? `${opening.slice(0, 200)}…` : opening;
	}

	// Best-effort accessible name for the focused control:
	// ScannerStateScan.stateName (aria-label, aria-labelledby, first
	// heading, title), then an associated <label>, then trimmed text or
	// value — the walker's ~60-character clipping shape.
	function dialogFocusName(el) {
		try {
			const stateNamed = window.ScannerStateScan.stateName(el, document);
			if (stateNamed) return stateNamed;
		} catch (err) { /* naming is best effort */ }
		let name = '';
		try {
			if (el.labels && el.labels.length) name = el.labels[0].textContent || '';
			if (!name) name = el.textContent || el.value || '';
		} catch (err) { /* naming is best effort */ }
		const trimmed = String(name).trim().replace(/\s+/g, ' ');
		return trimmed.length > 60 ? `${trimmed.slice(0, 57)}…` : trimmed;
	}

	// The current visible dialog or menu with the element in hand: the
	// watcher's visibility gate over dialog and menu candidates only, the
	// fixed-overlay heuristic standing down while any is visible. First
	// visible candidate wins (document order).
	function currentDialogCandidate() {
		const cache = new Map();
		const structural = window.ScannerStateScan.findStateCandidates(document, isScannerOwnNode)
			.filter(candidate => (candidate.kind === 'dialog' || candidate.kind === 'menu') && stateVisibleOnPage(candidate.el, cache));
		const candidates = structural.length ? structural : fixedOverlayCandidates('dialog', cache);
		return candidates.length ? candidates[0] : null;
	}

	function dialogCheck(message) {
		try {
			if (typeof window.ScannerStateScan === 'undefined') return { ok: false, error: 'unavailable' };
			const stopSelectors = Array.isArray(message && message.stops)
				? message.stops.map(selector => String(selector || ''))
				: [];
			const candidate = currentDialogCandidate();
			const dialogEl = candidate ? candidate.el : null;
			const dialog = candidate
				? {
					signature: window.ScannerStateScan.stateSignature(candidate, document),
					label: window.ScannerStateScan.stateLabelFor(candidate, document),
					name: window.ScannerStateScan.stateName(dialogEl, document),
					kind: candidate.kind,
					selector: dialogSelectorFor(dialogEl),
					html: dialogHtmlSnippet(dialogEl),
				}
				: null;
			const active = document.activeElement;
			const isBody = !active || active === document.body || active === document.documentElement;
			const focus = {
				inside: !!(dialogEl && active && dialogEl.contains(active)),
				selector: active && !isBody ? dialogSelectorFor(active) : '',
				name: active && !isBody ? dialogFocusName(active) : '',
				tag: active ? String(active.tagName || '').toLowerCase() : '',
				isBody,
			};
			// Each recorded stop is re-resolved against the live page:
			// `resolved: false` is honest about a selector the page no longer
			// matches; `inside` is null whenever no dialog is open to contain
			// anything.
			const stops = stopSelectors.map(selector => {
				let el = null;
				try {
					el = selector ? document.querySelector(selector) : null;
				} catch (err) {
					el = null; // an unsupported selector is an unresolved stop, not a failure
				}
				if (!el) return { selector, resolved: false, inside: null };
				return { selector, resolved: true, inside: dialogEl ? dialogEl.contains(el) : null };
			});
			return { ok: true, dialog, focus, stops };
		} catch (err) {
			return { ok: false, error: String(err && err.message || err) };
		}
	}

	// This router answers one-shot request/response messages only. Anything
	// that must keep listeners alive between messages (the tab-stop recorder's
	// focusin/keydown instrumentation) lives in helpers.js, so the scan
	// pipeline never carries page-event state of its own.
	chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
		if (!message || typeof message.type !== 'string') return undefined;
		switch (message.type) {
			case 'scanner:ping':
				sendResponse({ ok: true });
				return undefined;
			case 'scanner:run-axe':
				runAxe(message).then(sendResponse);
				return true;
			case 'scanner:detect-elements':
				sendResponse(detectElements());
				return undefined;
			case 'scanner:contrast-batch':
				contrastBatch(message.payload || {}).then(sendResponse).catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'scanner:contrast-arm-hide':
				contrastArmHide().then(sendResponse).catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'scanner:contrast-show-text':
				contrastShowText().then(sendResponse).catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'scanner:contrast-cleanup':
				sendResponse(contrastCleanup());
				return undefined;
			case 'scanner:prepare-capture':
				// Each screenshot in the 200% text view gives the run its full time again.
				if (textResizeRun) armTextResizeWatchdog();
				prepareCapture(message.payload || {}).then(sendResponse).catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'scanner:capture-still':
				sendResponse(captureStill());
				return undefined;
			case 'scanner:highlight':
				prepareCapture(Object.assign({}, message.payload, { description: '' })).then(sendResponse).catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'scanner:select-region':
				selectRegion().then(sendResponse).catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'scanner:cancel-region':
				sendResponse(cancelRegion());
				return undefined;
			case 'walker:move':
				sendResponse(walkerMove(message.payload || {}));
				return undefined;
			case 'walker:counts':
				sendResponse(walkerCounts(message.typeIds));
				return undefined;
			case 'walker:code-instances':
				sendResponse(walkerCodeInstances(message.typeIds));
				return undefined;
			case 'walker:code-card':
				walkerCodeCard(message.payload || {}).then(sendResponse)
					.catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'scanner:watch-states':
				sendResponse(startStateWatch(message));
				return undefined;
			case 'scanner:state-snapshot':
				sendResponse(stateSnapshot());
				return undefined;
			case 'scanner:state-probe':
				sendResponse(stateProbe());
				return undefined;
			case 'scanner:dialog-check':
				sendResponse(dialogCheck(message));
				return undefined;
			case 'scanner:reflow-metrics':
				sendResponse(reflowMetrics());
				return undefined;
			case 'scanner:text-resize-apply':
				sendResponse(textResizeApply());
				return undefined;
			case 'scanner:text-resize-measure':
				sendResponse(textResizeMeasure());
				return undefined;
			case 'scanner:text-resize-restore':
				sendResponse(textResizeRestore(message.scroll));
				return undefined;
			case 'scanner:content-style':
				sendResponse(contentStyleRules());
				return undefined;
			case 'scanner:ai-page-context':
				sendResponse(aiPageContext());
				return undefined;
			case 'scanner:ai-image-contexts':
				sendResponse(aiImageContexts());
				return undefined;
			case 'scanner:ai-locate-image':
				aiLocateImage(message).then(sendResponse, err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'scanner:overlay-drawn':
				// The panel shows its one Clear page overlay control from this
				// answer, so it reads what is on the page rather than what the
				// panel remembers drawing.
				sendResponse({ ok: true, drawn: !!(document.getElementById(OVERLAY_ID) || document.getElementById(WALKER_OUTLINE_ID)), staged: !!staged });
				return undefined;
			case 'scanner:annotation-style':
				takeAnnotationSettings(message.settings);
				restyleStaged();
				sendResponse({ ok: true });
				return undefined;
			case 'scanner:staged-reveal':
				revealStaged();
				sendResponse({ ok: true, staged: !!staged });
				return undefined;
			case 'scanner:clear-overlay':
				// The staged overlay stays as it is; whoever hid it shows it again.
				if (message.keepStaged && staged) {
					const keep = staged.drawn.container;
					document.querySelectorAll(`#${OVERLAY_ID}`).forEach(node => { if (node !== keep) node.remove(); });
					removeWalkerOutline();
					sendResponse({ ok: true, staged: true });
					return undefined;
				}
				removeOverlay();
				// One dismissal clears everything the Scanner has drawn on the
				// page, the walker's outline included.
				removeWalkerOutline();
				// A screenshot in the 200% text view clears only its own marks.
				if (!message.keepTextSize) textResizeRestore(textResizeRun && textResizeRun.scroll);
				sendResponse({ ok: true });
				return undefined;
			default:
				return undefined;
		}
	});
}());
