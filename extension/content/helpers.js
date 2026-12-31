/* Auditpad Scanner — manual test helper instrumentation.
   Injected on demand alongside the shared helper modules (never at page
   load). Provides the in-page half of the guided manual helpers:
   the tab-stop recorder and path overlay, heading and landmark collection,
   target-size scanning, the text-spacing override, and scroll-and-focus
   for guided checking. The service worker owns orchestration and
   screenshot capture; the side panel renders results. This file only acts
   on messages, reports data back, and draws overlays.
   Unlike the scan pipeline's one-shot overlay, the tab-stop recorder keeps
   its focus and keyboard listeners alive between messages, from the start
   of a recording until it stops.

   This file runs in EVERY frame of the page, not just the top one: focusin
   does not cross a browsing-context boundary, so a tab stop inside a cookie
   banner, an embedded video, a map or a third-party form would otherwise be
   invisible to the recorder and the recorded order would not be the order
   the auditor's keyboard actually took. Each frame instruments its own
   document and draws its own badges in its own coordinates; the TOP frame
   holds the one aggregated sequence, and child frames report to it through
   the service worker (the only authenticated route between frames of the
   same tab). See the tab-stop recorder section for the ordering contract. */
/* global ScannerHelpers, ScannerTargetSize, ScannerStructure, ScannerPalette, ScannerConsistency, ScannerTextLanguage, ScannerLinkCues */
(function () {
	'use strict';

	if (window.__a11yScannerHelpersLoaded) return;
	window.__a11yScannerHelpersLoaded = true;

	/* Which half of the recorder this copy is. The top frame aggregates and
	   owns everything that must happen once per page (the sequence, the
	   panel broadcasts, the sequential-focus-start reset, the page-focus
	   handover watcher); every frame — top included — records its own
	   document's focus and draws its own badges. */
	const IS_TOP_FRAME = (function () {
		try { return window === window.top; } catch (err) { return false; }
	}());

	/* A per-document identity for this frame's recorder. Every stop carries
	   it, so the aggregator and the panel can tell one frame's stops from
	   another's and address a renumber back to the frame that drew the
	   badge. Random per document: frame ids belong to the worker and are
	   never visible in the page. */
	const FRAME_TOKEN = `f${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

	// Instrumentation visuals (badges, path, boxes, labels) and the capture
	// annotation card live in separate containers, so the card can be cleared
	// after a screenshot without losing the working overlay.
	const OVERLAY_ID = '__a11y-scanner-helper-overlay';
	const ANNOT_ID = '__a11y-scanner-helper-annotation';
	const SPACING_STYLE_ID = '__a11y-scanner-spacing-style';
	const PAGE_VIEW_STYLE_ID = '__a11y-scanner-page-view-style';
	const PAGE_VIEW_SVG_ID = '__a11y-scanner-page-view-svg';
	const PAGE_VIEW_FILTER_ID = '__a11y-scanner-page-view-filter';
	const DISPLAY_STYLE_ID = '__a11y-scanner-display-style';
	// Marks the top-level nodes of the recording bar's shadow tree. The display tool's rules reach into shadow trees, where the host's id excludes nothing, so they skip nodes carrying it.
	const OWN_MARKER_ATTRIBUTE = 'data-a11y-scanner-own';
	const Z_INDEX = '2147483645';
	/* The look every mark takes: the auditor's annotation settings resolved
	   by ScannerPalette.annotationStyle. The worker sends the settings with
	   each annotation and whenever they change; until then the defaults draw. */
	let annotationLook = ScannerPalette.annotationStyle(null);

	function takeAnnotationSettings(settings) {
		if (settings && typeof settings === 'object') annotationLook = ScannerPalette.annotationStyle(settings);
		return annotationLook;
	}

	// A fresh script asks once for the stored style. Nothing waits on the
	// answer: a capture brings the settings with it anyway.
	try {
		Promise.resolve(chrome.runtime.sendMessage({ type: 'scanner:annotation-style-get' })).then(reply => {
			if (!reply || !reply.annotation) return;
			takeAnnotationSettings(reply.annotation);
			restyleMarks();
		}).catch(() => { /* worker unavailable – the defaults draw */ });
	} catch (err) { /* extension reloading */ }

	// The on-page heads-up card is
	// registered here as an own-node so it can never pollute a tab-stop
	// recording, a mutation count or an obscured measurement.
	const CARD_HOST_ID = '__a11y-scanner-card';

	// The recording bar is the recorder's own control, so focus reaching it
	// is never a stop of the page under test.
	const RECORDING_BAR_ID = '__a11y-scanner-recording-bar';

	// The outline drawn around the element under the pointer while picking.
	const INSPECT_ID = '__a11y-scanner-inspect-outline';

	// The ring that marks an element the auditor asked to see on the page.
	const PULSE_ID = '__a11y-scanner-helper-pulse';

	/* Every node the Scanner puts on the page, the style and filter nodes of
	   the page view, the display changes and the text spacing included. Mutation counts and page
	   measurements must never take one for the page's own content. */
	const OWN_NODE_SELECTOR = [
		OVERLAY_ID, ANNOT_ID, CARD_HOST_ID, '__a11y-scanner-card-notice', RECORDING_BAR_ID, INSPECT_ID, PULSE_ID,
		SPACING_STYLE_ID, PAGE_VIEW_STYLE_ID, PAGE_VIEW_SVG_ID, PAGE_VIEW_FILTER_ID, DISPLAY_STYLE_ID,
	].map(id => `#${id}`).join(', ');

	function ownNode(el) {
		if (typeof window.ScannerDomIdentity !== 'undefined' && typeof window.ScannerDomIdentity.isScannerOwn === 'function') {
			return window.ScannerDomIdentity.isScannerOwn(el);
		}
		return !!(el && el.closest && el.closest(OWN_NODE_SELECTOR));
	}

	function styleBlock(el, styles) {
		Object.keys(styles).forEach(key => el.style.setProperty(key, styles[key], 'important'));
	}

	function overlayRoot() {
		let root = document.getElementById(OVERLAY_ID);
		if (!root) {
			root = document.createElement('div');
			root.id = OVERLAY_ID;
			root.setAttribute('aria-hidden', 'true');
			styleBlock(root, {
				'position': 'absolute', 'top': '0', 'left': '0', 'width': '0', 'height': '0',
				'z-index': Z_INDEX, 'pointer-events': 'none',
			});
			document.documentElement.appendChild(root);
		}
		return root;
	}

	let stopRuler = null;
	let targetSizeLabels = [];

	function clearOverlay() {
		stopRuler?.();
		targetSizeLabels = [];
		const root = document.getElementById(OVERLAY_ID);
		if (root) root.remove();
		// The badge elements went with the root, so the map that tracks them
		// for renumbering must not keep pointing at detached nodes.
		if (recorder && recorder.badges) recorder.badges.clear();
		clearAnchors();
	}

	/* Whether the overlay root holds anything visible. A target-size check
	   with no failures leaves an empty root, and the recorder's badge layer
	   and path exist before the first stop is drawn. */
	function overlayHasMarks() {
		const root = document.getElementById(OVERLAY_ID);
		if (!root) return false;
		return Array.from(root.children).some(child => {
			if (child === recorder.badgeLayer) return child.children.length > 0;
			if (child === recorder.svg) {
				const line = child.querySelector('polyline');
				return !!line && String(line.getAttribute('points') || '').trim() !== '';
			}
			return true;
		});
	}

	/* ---- Anchored overlay marks ----
	   Every mark drawn over a page element (tab-stop badges, heading and
	   landmark labels, target-size boxes, reading-order numbers) is placed
	   from that element's live rect, not from the rect it had when it was
	   drawn. The page reflows under the overlay whenever the viewport
	   changes — the side panel opening or closing, a window resize, a zoom,
	   content loading — and a mark placed once would then point at whatever
	   moved into its old position. Each mark registers its element and a
	   placement function; the overlay re-runs every placement on resize,
	   scroll and any size change of the document or an anchored element, at
	   most once per animation frame. A mark whose element has left the page
	   or stopped rendering is hidden rather than left pointing at nothing. */
	function anchorRect(target) {
		if (!target || !target.isConnected || !isVisible(target)) return null;
		return pageRect(target);
	}

	const anchors = ScannerHelpers.createOverlayAnchors(window, {
		rectOf: anchorRect,
		isOwn: ownNode,
		afterReposition: () => {
			placeTargetSizeLabels();
			if (recorder) {
				sizeStopPath();
				repaintStopPath();
			}
		},
	});

	/* Register marks that follow `target`. `nodes` are the overlay elements
	   hidden while the target is gone; `place(rect)` moves them to the
	   target's page rect, and is called with null while it is gone. */
	function anchorOverlay(target, nodes, place) {
		return anchors.add(target, nodes, place);
	}

	function dropAnchor(anchor) {
		anchors.drop(anchor);
	}

	function clearAnchors() {
		anchors.clear();
	}

	function moveTo(node, x, y) {
		node.style.setProperty('left', `${Math.max(0, x)}px`, 'important');
		node.style.setProperty('top', `${Math.max(0, y)}px`, 'important');
	}

	function clearAnnotation() {
		const card = document.getElementById(ANNOT_ID);
		if (card) card.remove();
	}

	function waitForPaint() {
		return new Promise(resolve => {
			requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 150)));
		});
	}

	function pageRect(el) {
		const r = el.getBoundingClientRect();
		return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
	}

	// The nearest ancestor-or-self matching `selector`, climbing out of
	// shadow roots through their hosts, which `closest` alone does not cross.
	function closestAcrossShadow(el, selector) {
		for (let node = el; node && node.closest; node = node.getRootNode && node.getRootNode().host) {
			const hit = node.closest(selector);
			if (hit) return hit;
		}
		return null;
	}

	// Laid out, big enough to see, not hidden by visibility or a closed
	// section, and not inert. Opacity is left alone: a custom checkbox drawn
	// at opacity 0 is still the target a pointer reaches.
	function isVisible(el) {
		if (!el.getClientRects || !el.getClientRects().length) return false;
		const r = el.getBoundingClientRect();
		if (r.width < 1 || r.height < 1) return false;
		if (typeof el.checkVisibility === 'function'
			&& !el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: false })) return false;
		return !closestAcrossShadow(el, '[inert]');
	}

	function containsAcrossShadow(container, el) {
		for (let node = el; node; node = node.getRootNode && node.getRootNode().host) {
			if (container.contains(node)) return true;
		}
		return false;
	}

	// Left out of the accessibility tree for everyone: display:none,
	// visibility:hidden, aria-hidden or inert on the element or an ancestor.
	// Text that is only moved or clipped off screen is not in this set.
	function hiddenFromEveryone(el) {
		if (typeof el.checkVisibility === 'function'
			&& !el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: false })) return true;
		return !!closestAcrossShadow(el, '[aria-hidden="true"], [inert]');
	}

	/* A short, re-findable selector: id if there is one, otherwise a
	   nth-of-type path (capped depth — precision beats completeness here). */
	function cssPath(el) {
		if (!(el instanceof Element)) return '';
		if (el.id) return `#${(window.CSS && CSS.escape) ? CSS.escape(el.id) : el.id}`;
		const parts = [];
		let node = el;
		let depth = 0;
		while (node && node.nodeType === 1 && node.tagName !== 'HTML' && depth < 6) {
			const tag = node.tagName.toLowerCase();
			if (node.id) {
				parts.unshift(`#${(window.CSS && CSS.escape) ? CSS.escape(node.id) : node.id}`);
				break;
			}
			let index = 1;
			let sibling = node.previousElementSibling;
			while (sibling) {
				if (sibling.tagName === node.tagName) index += 1;
				sibling = sibling.previousElementSibling;
			}
			parts.unshift(`${tag}:nth-of-type(${index})`);
			node = node.parentElement;
			depth += 1;
		}
		return parts.join(' > ');
	}

	/* The same path with each open shadow root on the way written as a
	   ' >>> ' step, the form the content script's findElement resolves: the
	   host's path, then the path inside its root. */
	const SHADOW_STEP_SEPARATOR = ' >>> ';

	function deepPath(el) {
		const root = el && el.getRootNode ? el.getRootNode() : null;
		if (root && root.host) return `${deepPath(root.host)}${SHADOW_STEP_SEPARATOR}${cssPath(el)}`;
		return cssPath(el);
	}

	/* The element an id reference on `el` names. A reference reaches only
	   its own document or shadow root, and the same id may be used again
	   outside it. */
	function elementById(el, id) {
		const root = el.getRootNode();
		return (root.getElementById ? root : document).getElementById(id);
	}

	function findByPath(selector) {
		const steps = String(selector || '').split(SHADOW_STEP_SEPARATOR).map(step => step.trim()).filter(Boolean);
		let scope = document;
		let found = null;
		for (let i = 0; i < steps.length; i += 1) {
			if (!scope) return null;
			try { found = scope.querySelector(steps[i]); } catch (err) { return null; }
			if (!found) return null;
			scope = found.shadowRoot || null;
		}
		return found;
	}

	function snippetOf(el, maxLength) {
		return String(el.outerHTML || '').slice(0, maxLength || 200);
	}

	/* The accessible name a list shows is the vendored engine's computation
	   (axe.commons.text.accessibleText), so an auditor reads the name assistive
	   technology gets. The engine is in this world only when a scan or the
	   helper injection put it there, and its text computation needs the
	   engine's virtual tree, which axe.run builds and clears for itself:
	   setup throws while a run holds a tree, and a teardown from here would
	   pull the tree out from under it. So the tree is built here only when
	   none exists, shared by every call in one synchronous burst (a collector
	   loops over hundreds of elements) and torn down in a microtask, which
	   runs before any task and so before a scan can start. Where the engine
	   is absent, busy or throws, the name falls back to heuristicLabelText. */
	let namingTreeOwned = false;
	let namingTreeDocument = null;

	/* The engine with its virtual tree up for `doc` (the page's own document
	   unless a same-origin frame's is asked for), or null where it is absent
	   or busy. The engine holds one tree at a time and its tree never crosses
	   a frame, so a tree this file built for another document is replaced
	   within the same burst; a tree anyone else built is never touched. */
	function namingEngine(doc) {
		const engine = window.axe;
		const target = doc || document;
		if (!engine || !engine.commons || !engine.commons.text || typeof engine.setup !== 'function') return null;
		if (namingTreeOwned && namingTreeDocument !== target) {
			try { engine.teardown(); } catch (err) { /* nothing left to release */ }
			namingTreeOwned = false;
			try {
				engine.setup(target.documentElement);
			} catch (err) {
				return null;
			}
			namingTreeOwned = true;
			namingTreeDocument = target;
		} else if (!namingTreeOwned) {
			try {
				engine.setup(target.documentElement);
			} catch (err) {
				return null;
			}
			namingTreeOwned = true;
			namingTreeDocument = target;
			Promise.resolve().then(() => {
				namingTreeOwned = false;
				namingTreeDocument = null;
				try { engine.teardown(); } catch (err) { /* nothing left to release */ }
			});
		}
		return engine;
	}

	function specAccessibleName(el) {
		const engine = namingEngine(el && el.ownerDocument);
		if (!engine) return null;
		try {
			const text = engine.commons.text.accessibleText(el);
			return typeof text === 'string' ? text : null;
		} catch (err) {
			return null;
		}
	}

	function accessibleName(el) {
		const spec = specAccessibleName(el);
		if (spec === null) return heuristicLabelText(el);
		const name = spec.replace(/\s+/g, ' ').trim().slice(0, 80);
		// An element hidden from assistive technology computes no name. A
		// list still shows its label text, so a hidden heading or control is
		// told apart from one that is empty or unnamed.
		if (!name && (hiddenFromAll(el) || !isShown(el))) return heuristicLabelText(el);
		return name;
	}

	// A label's own words: a control nested inside the label (a select and
	// its options) is not part of the name, and words keep their spaces.
	function labelOwnText(label) {
		const copy = label.cloneNode(true);
		copy.querySelectorAll('select, textarea, input, button, [aria-hidden="true"]').forEach(node => node.remove());
		return (copy.textContent || '').replace(/\s+/g, ' ').trim();
	}

	/* The text a sighted reader would take as the element's label: the
	   fallback for accessibleName, and the reading-order blocks' text, where
	   a paragraph has no name to compute. */
	function heuristicLabelText(el) {
		const aria = el.getAttribute && el.getAttribute('aria-label');
		if (aria && aria.trim()) return aria.trim().slice(0, 80);
		const labelledBy = el.getAttribute && el.getAttribute('aria-labelledby');
		if (labelledBy) {
			const text = labelledBy.split(/\s+/)
				.map(id => { const ref = elementById(el, id); return ref ? ref.textContent.trim() : ''; })
				.filter(Boolean).join(' ');
			if (text) return text.slice(0, 80);
		}
		if (el.matches && el.matches('input, select, textarea')) {
			const labelled = el.labels && el.labels.length ? labelOwnText(el.labels[0]) : '';
			if (labelled) return labelled.slice(0, 80);
			const placeholder = el.getAttribute('placeholder');
			if (placeholder && placeholder.trim()) return placeholder.trim().slice(0, 80);
			if ((el.type === 'submit' || el.type === 'button') && el.value) return String(el.value).slice(0, 80);
		}
		const img = el.querySelector && el.querySelector('img[alt]');
		if (img && img.getAttribute('alt').trim()) return img.getAttribute('alt').trim().slice(0, 80);
		const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
		if (text) return text.slice(0, 80);
		const title = el.getAttribute && el.getAttribute('title');
		if (title && title.trim()) return title.trim().slice(0, 80);
		return '';
	}

	// ---- Capture annotation card (pinned, for full-viewport evidence) ----

	/* The same card the capture overlay draws, built by the same code, pinned
	   to the top left of the viewport. The card's position setting places
	   the overlay card only: a pinned card has no element to stand beside. */
	function drawAnnotationCard(payload) {
		clearAnnotation();
		const look = payload && payload.annotation ? takeAnnotationSettings(payload.annotation) : annotationLook;
		const card = ScannerHelpers.annotationCardNode(document, payload, look, 'pinned', { viewportWidth: document.documentElement.clientWidth });
		if (!card) return null;
		card.id = ANNOT_ID;
		card.style.setProperty('z-index', Z_INDEX, 'important');
		document.documentElement.appendChild(card);
		return card;
	}

	// ---- Scroll-and-focus (guided checking) ----

	/* Bring an element into view and give it REAL keyboard focus, so the
	   auditor sees its actual focus indicator (or the lack of one). A brief
	   pulse ring marks the element even when the page shows no indicator of
	   its own; it removes itself and never touches the working overlay. */
	function focusElement(selector) {
		// A path is short and can match more than one element, so the element
		// the inspector holds wins where its own path is the one asked for.
		const held = inspect.el && inspect.el.isConnected && deepPath(inspect.el) === selector ? inspect.el : null;
		const el = held || findByPath(selector);
		if (!el) return { ok: false, error: 'The element could not be found – the page may have changed since it was recorded.' };
		if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'nearest' });
		try { el.focus({ preventScroll: true }); } catch (err) { /* not focusable */ }
		const existing = document.getElementById(PULSE_ID);
		if (existing) existing.remove();
		const rect = pageRect(el);
		const pulse = document.createElement('div');
		pulse.id = PULSE_ID;
		pulse.setAttribute('aria-hidden', 'true');
		styleBlock(pulse, {
			'position': 'absolute', 'left': `${rect.x - 5}px`, 'top': `${rect.y - 5}px`,
			'width': `${rect.width + 10}px`, 'height': `${rect.height + 10}px`,
			'border': `3px dashed ${annotationLook.hex}`, 'border-radius': '4px',
			'box-shadow': `0 0 0 2px ${annotationLook.glow}`,
			'outline': `2px solid ${annotationLook.band}`, 'outline-offset': '2px',
			'forced-color-adjust': 'none',
			'box-sizing': 'border-box', 'pointer-events': 'none', 'z-index': Z_INDEX,
		});
		document.documentElement.appendChild(pulse);
		setTimeout(() => { if (pulse.isConnected) pulse.remove(); }, 1800);
		let active = document.activeElement;
		while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
		return { ok: true, focused: active === el };
	}

	// ---- Tab-stop recorder ----

	// Keydown keys counted as a deliberate move-focus intent, for the 3.2.1
	// unrequested-focus heuristic (Tab, arrow keys, Enter, Space — 'Spacebar'
	// covers older browsers that never adopted the ' ' key value).
	const INTENT_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Spacebar']);
	const UNREQUESTED_FOCUS_WINDOW_MS = 500;
	// A focus-obscured sample point only counts as "covered" when the element
	// on top (or a close ancestor) is author-positioned fixed/sticky — 2.4.11
	// is about overlays such as sticky headers/cookie banners, not ordinary
	// layout overlap noise.
	const OBSCURED_ANCESTOR_HOPS = 5;
	const DOM_CHANGE_NODE_THRESHOLD = 25;

	const recorder = {
		active: false,
		// This frame's own stops, in the order this document saw them.
		stops: [],
		// TOP FRAME ONLY: the aggregated cross-frame sequence, every stop in
		// keyboard order with its display number in `order`.
		sequence: [],
		// How many stops this frame has recorded in this recording — the
		// per-frame half of each stop's uid.
		localCount: 0,
		// uid -> { el, cx, cy } for the badges this frame drew, so a
		// renumber or a dropped stop can update this document's own overlay.
		badges: new Map(),
		// uid -> the element this frame recorded the stop on, so its badge
		// can follow the element when the page reflows.
		elements: new Map(),
		lastElement: null,
		// True once focus has left this document (to the browser's own
		// controls, another window or a parent frame) since the last stop.
		focusLeft: false,
		pending: null, // { element, stop, focusedStyle, href }
		svg: null,
		badgeLayer: null,
		mutationObserver: null,
		mutationCount: 0,
		lastIntentAt: 0,
		// Bumped on every start/stop so a deferred (rAF) obscured measurement
		// scheduled for an old recording never writes onto a stop of a new one.
		generation: 0,
		// True when the auditor started this recording with the explicit,
		// announced Start action. An explicit recording is never
		// stopped by anything but the auditor — auto-arm housekeeping leaves
		// it alone.
		explicit: false,
	};

	// A focus ring is often drawn by ::before or ::after, whose styles the
	// element's own computed style never shows.
	function styleSnapshot(el) {
		const own = window.getComputedStyle(el);
		const read = s => [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.backgroundColor, s.borderTopColor, s.borderBottomColor, s.textDecorationLine].join('|');
		const drawn = ['::before', '::after'].map(pseudo => {
			const s = window.getComputedStyle(el, pseudo);
			if (!s || !s.content || s.content === 'none' || s.content === 'normal') return '';
			return [read(s), s.content, s.display, s.visibility, s.opacity, s.transform, s.width, s.height].join('|');
		});
		return [read(own)].concat(drawn).join('||');
	}

	function onIntentKeydown(event) {
		if (event && INTENT_KEYS.has(event.key)) recorder.lastIntentAt = Date.now();
	}

	function onIntentPointerdown() {
		recorder.lastIntentAt = Date.now();
	}

	/* Counts nodes added/removed anywhere on the page except inside the
	   recorder's own overlay layers, so drawing badges/paths is never
	   mistaken for a WCAG 3.2.1 on-focus page change. Advisory only — an
	   observer failure must never stop recording. */
	function onDomMutation(mutations) {
		try {
			for (let i = 0; i < mutations.length; i++) {
				const m = mutations[i];
				if (ownNode(m.target)) continue;
				recorder.mutationCount += (m.addedNodes ? m.addedNodes.length : 0) + (m.removedNodes ? m.removedNodes.length : 0);
			}
		} catch (err) { /* advisory only */ }
	}

	/* WCAG 2.4.11 focus-obscured heuristic: sample the focused element's
	   centre plus its four corners (inset 2px) and ask the browser what is
	   actually rendered on top at each point. A point counts as covered only
	   when the element on top is not the focused element (or its container/
	   contents) and is, or sits within a few ancestors of, something
	   fixed/sticky positioned — an author-created overlay, which is what
	   2.4.11 cares about. Returns 'full' when every sampled point is
	   covered, 'partial' when only some are, or null when nothing is
	   covered or the element has no on-screen rect to sample. */
	function measureObscured(el) {
		const rect = el.getBoundingClientRect();
		const vw = document.documentElement.clientWidth;
		const vh = document.documentElement.clientHeight;
		const left = Math.max(0, rect.left);
		const top = Math.max(0, rect.top);
		const right = Math.min(vw, rect.right);
		const bottom = Math.min(vh, rect.bottom);
		if (right <= left || bottom <= top) return null;
		const inset = 2;
		const points = [
			[(left + right) / 2, (top + bottom) / 2],
			[Math.min(right, left + inset), Math.min(bottom, top + inset)],
			[Math.max(left, right - inset), Math.min(bottom, top + inset)],
			[Math.min(right, left + inset), Math.max(top, bottom - inset)],
			[Math.max(left, right - inset), Math.max(top, bottom - inset)],
		];
		let covered = 0;
		points.forEach(([x, y]) => {
			let above;
			try { above = document.elementFromPoint(x, y); } catch (err) { above = null; }
			if (!above || ownNode(above)) return;
			if (above === el || el.contains(above) || above.contains(el)) return;
			let node = above;
			let hops = 0;
			let overlay = false;
			while (node && hops <= OBSCURED_ANCESTOR_HOPS) {
				let position = '';
				try { position = window.getComputedStyle(node).position; } catch (err) { /* unmeasurable node — skip */ }
				if (position === 'fixed' || position === 'sticky') { overlay = true; break; }
				node = node.parentElement;
				hops += 1;
			}
			if (overlay) covered += 1;
		});
		if (covered === 0) return null;
		return covered === points.length ? 'full' : 'partial';
	}

	/* Scrolling settles a frame after focus lands, so the obscured check runs
	   one requestAnimationFrame after the stop is recorded. Silently gives up
	   (leaves the stop's obscured field at null) if rAF is unavailable or the
	   element has since left the document. */
	function scheduleObscuredMeasurement(el, stop) {
		const generation = recorder.generation;
		try {
			requestAnimationFrame(() => {
				// A start/stop between scheduling and firing invalidates this
				// measurement — it would now write onto a stop belonging to a
				// different recording.
				if (generation !== recorder.generation) return;
				let obscured = null;
				try {
					if (el && el.isConnected) obscured = measureObscured(el);
				} catch (err) { obscured = null; }
				if (!obscured) return;
				if (stop && stop.obscured === null) applyStopUpdate(stop, { obscured });
			});
		} catch (err) { /* requestAnimationFrame unavailable — measurement skipped */ }
	}

	// The path's canvas covers the whole document as it is now laid out, so a
	// page that grew after recording started still shows the path's far end.
	function sizeStopPath() {
		if (!recorder.svg) return;
		const width = Math.max(document.documentElement.scrollWidth, document.documentElement.clientWidth);
		const height = Math.max(document.documentElement.scrollHeight, document.documentElement.clientHeight);
		recorder.svg.setAttribute('width', String(width));
		recorder.svg.setAttribute('height', String(height));
	}

	function ensureRecorderLayers() {
		const root = overlayRoot();
		if (!recorder.badgeLayer || !recorder.badgeLayer.isConnected) {
			recorder.badgeLayer = document.createElement('div');
			recorder.badgeLayer.setAttribute('data-a11y-tab-badges', '');
			root.appendChild(recorder.badgeLayer);
		}
		if (!recorder.svg || !recorder.svg.isConnected) {
			const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
			styleBlock(svg, { 'position': 'absolute', 'left': '0', 'top': '0', 'pointer-events': 'none', 'overflow': 'visible', 'forced-color-adjust': 'none' });
			const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
			polyline.setAttribute('fill', 'none');
			polyline.setAttribute('stroke', recorderInk());
			polyline.setAttribute('stroke-width', '2.5');
			polyline.setAttribute('stroke-opacity', '0.85');
			polyline.setAttribute('stroke-linejoin', 'round');
			svg.appendChild(polyline);
			recorder.svg = svg;
			root.appendChild(svg);
			sizeStopPath();
		}
	}

	function recorderInk() {
		return annotationLook.colour === ScannerPalette.annotationStyleDefaults.colour
			? ScannerPalette.recorderInk : annotationLook.hex;
	}

	// Leave a gap beside the control. In a crowded row, try the other
	// corners before covering the neighbouring control.
	function placeStopBadge(entry, rect) {
		const size = entry.size;
		const top = Math.max(0, rect.y - size / 2);
		const edge = window.scrollX + window.innerWidth;
		const start = Math.max(0, Math.min(rect.x, edge - size));
		const choices = [
			[rect.x - size - 3, top],
			[rect.x + rect.width + 3, top],
			[start, rect.y - size - 3],
			[start, rect.y + rect.height + 3],
		].filter(([x, y]) => x >= 0 && x + size <= edge && y >= 0);
		const clear = ([x, y]) => !document.elementFromPoint?.(
			x + size / 2 - window.scrollX, y + size * 0.75 - window.scrollY
		)?.closest(FOCUSABLE_SELECTOR);
		const [x, y] = choices.find(clear) || choices[0] || [0, top];
		moveTo(entry.el, x, y);
		entry.cx = Math.round(x + size / 2);
		entry.cy = Math.round(y + size / 2);
		entry.rect = rect;
	}

	/* Badges are drawn in the document that recorded the stop, using that
	   document's own frame-relative coordinates — a child frame's rects mean
	   nothing in the top document, so no frame ever draws into another. The
	   number is the aggregated sequence number, which a child frame learns
	   from the top frame's reply rather than counting for itself. The badge
	   is anchored to the element it marks, so it follows that element
	   through every reflow; `rect` (the rect at recording time) only places
	   a badge whose element this frame no longer holds. */
	function drawStopBadge(rect, number, uid, stop) {
		ensureRecorderLayers();
		const badge = document.createElement('div');
		badge.setAttribute('data-a11y-stop-uid', uid);
		styleBlock(badge, {
			'position': 'absolute',
			'align-content': 'center', 'border-radius': '50%',
			'forced-color-adjust': 'none',
			'font-family': '-apple-system, "Segoe UI", Roboto, Arial, sans-serif', 'font-size': '16px', 'font-weight': '700',
			'line-height': '1', 'text-align': 'center', 'padding': '0',
			'box-sizing': 'border-box', 'pointer-events': 'none', 'z-index': Z_INDEX,
		});
		recorder.badgeLayer.appendChild(badge);
		const entry = {
			el: badge,
			number,
			stop: stop || null,
			rect,
			hidden: false,
			anchor: null,
		};
		recorder.badges.set(uid, entry);
		paintBadge(entry);
		const target = recorder.elements.get(uid);
		if (target) {
			entry.anchor = anchorOverlay(target, [badge], live => {
				entry.hidden = !live;
				if (!live) return;
				placeStopBadge(entry, live);
			});
		}
		repaintStopPath();
	}

	/* A stop with an advisory flag shows it on the page as well as in the
	   panel: the number gains a "!" and the badge a dark fill with a dashed
	   ring, so the mark does not rest on colour alone. The flags are the
	   panel's own (ScannerHelpers.stopFlags) less the visual jump, which
	   needs the previous stop of the page-wide sequence. */
	/* The dark band is a ring outside the badge's own border, because a
	   flagged badge already uses its outline for the dashed-ring cue. */
	function badgeShadow() {
		return `0 0 0 4px ${annotationLook.band}, 0 1px 4px ${ScannerPalette.overlayShadow}`;
	}

	/* Repaint the tab-stop badges and path in the current look. Other
	   marks take it the next time they are drawn. */
	function restyleMarks() {
		recorder.badges.forEach(paintBadge);
		const polyline = recorder.svg && recorder.svg.querySelector('polyline');
		if (polyline) polyline.setAttribute('stroke', recorderInk());
		repaintStopPath();
	}

	function paintBadge(entry) {
		if (!entry || !entry.el) return;
		let flagged = false;
		try { flagged = !!entry.stop && ScannerHelpers.stopFlags(entry.stop, null).length > 0; } catch (err) { flagged = false; }
		entry.el.textContent = flagged ? `${entry.number}!` : String(entry.number);
		entry.size = Math.max(30, 12 + entry.el.textContent.length * 10);
		styleBlock(entry.el, { width: `${entry.size}px`, height: `${entry.size}px` });
		placeStopBadge(entry, entry.rect);
		if (flagged) {
			entry.el.setAttribute('data-a11y-stop-flagged', '');
			entry.el.style.setProperty('background', ScannerPalette.recorderInk, 'important');
			entry.el.style.setProperty('color', ScannerPalette.badgeText, 'important');
			entry.el.style.setProperty('border', `3px dashed ${ScannerPalette.highlightGlow}`, 'important');
			entry.el.style.setProperty('outline', `2px solid ${recorderInk()}`, 'important');
			entry.el.style.setProperty('box-shadow', badgeShadow(), 'important');
		} else {
			entry.el.removeAttribute('data-a11y-stop-flagged');
			entry.el.style.setProperty('background', recorderInk(), 'important');
			entry.el.style.setProperty('color', recorderInk() === ScannerPalette.recorderInk ? ScannerPalette.badgeText : annotationLook.onColour, 'important');
			entry.el.style.setProperty('border', `2px solid ${annotationLook.glow}`, 'important');
			entry.el.style.setProperty('box-shadow', recorderInk() === ScannerPalette.recorderInk ? 'none' : badgeShadow(), 'important');
			entry.el.style.removeProperty('outline');
		}
	}

	// The path joins this frame's own badges in this frame's own recording
	// order, which a renumber never changes — a frame's stops keep their
	// relative order however the cross-frame sequence is renumbered.
	function repaintStopPath() {
		if (!recorder.svg) return;
		const points = [];
		// A stop whose element has gone leaves the path rather than bending
		// it towards a place nothing is.
		recorder.badges.forEach(entry => { if (!entry.hidden && !entry.dropped) points.push(`${entry.cx},${entry.cy}`); });
		recorder.svg.querySelector('polyline').setAttribute('points', points.join(' '));
	}

	/* Apply a renumber broadcast to this frame's badges: stops the aggregator
	   dropped lose their badge, the rest take their new number. Idempotent —
	   the frame that raised the renumber also receives the broadcast. */
	function applyRenumber(message) {
		const orders = (message && message.orders) || {};
		const removed = (message && message.removed) || [];
		removed.forEach(uid => {
			const entry = recorder.badges.get(uid);
			if (!entry) return;
			if (entry.el && entry.el.isConnected) entry.el.remove();
			if (entry.anchor) dropAnchor(entry.anchor);
			recorder.badges.delete(uid);
		});
		recorder.badges.forEach((entry, uid) => {
			if (typeof orders[uid] === 'number' && entry.el) {
				entry.number = orders[uid];
				paintBadge(entry);
			}
		});
		repaintStopPath();
	}

	/* Hide the badges of the stops the auditor took out of the list, and show
	   again any they brought back. The badges stay, so Undo needs no redraw. */
	function applyKeptStops(removed) {
		const dropped = new Set(Array.isArray(removed) ? removed : []);
		recorder.badges.forEach((entry, uid) => {
			entry.dropped = dropped.has(uid);
			if (entry.el) entry.el.style.setProperty('visibility', entry.dropped ? 'hidden' : 'visible', 'important');
		});
		repaintStopPath();
	}

	function notifyPanel(message) {
		try { chrome.runtime.sendMessage(message).catch(() => { /* panel closed */ }); } catch (err) { /* extension reloading */ }
	}

	// ---- Cross-frame plumbing ----

	/* Content scripts cannot message each other directly, and postMessage
	   would put audit evidence on a channel the page under test can read and
	   forge. Everything between frames therefore goes through the worker,
	   which knows the authentic sender frame: `helper-frame-relay` addresses
	   the top frame, `helper-frame-broadcast` addresses every frame. */
	function sendToWorker(message) {
		try {
			const result = chrome.runtime.sendMessage(message);
			return result && typeof result.then === 'function' ? result : Promise.resolve(result);
		} catch (err) {
			return Promise.reject(err);
		}
	}

	/* Relays are serialised: two stops recorded in this frame must reach the
	   aggregator in the order this frame recorded them, and the queue is only
	   ever as deep as the auditor's key presses are fast. */
	let relayChain = Promise.resolve();
	function queueRelay(task) {
		const run = relayChain.then(task);
		// The queue is never poisoned: one failed relay must not silence the
		// stops that follow it.
		relayChain = run.then(() => undefined, () => undefined);
		return run;
	}

	function relayToTopFrame(message) {
		return sendToWorker({ type: 'scanner:helper-frame-relay', message });
	}

	function broadcastToFrames(message) {
		sendToWorker({ type: 'scanner:helper-frame-broadcast', message }).catch(() => { /* frames may have gone */ });
	}

	// ---- The aggregated sequence (top frame only) ----

	/* The one ordered list of stops for the whole page. Whichever frame
	   recorded a stop, its position here is decided by the wall-clock instant
	   focus landed (`at`, taken in the recording frame): every frame of a tab
	   reads the same system clock, so the ordering key is independent of how
	   long a relay took to arrive. Relay latency therefore delays when a stop
	   appears, never where it appears.
	   Within one frame the key can tie (two stops in the same millisecond),
	   so insertion only moves past stops STRICTLY later than the newcomer —
	   equal keys keep arrival order, and arrival order within a frame is
	   guaranteed by the serialised relay queue.

	   Doorway stops (`frameEntry`, recorded by onFrameEntry) are the parent's
	   note that focus went into one of its child frames. When the frame
	   reports a stop of its own the doorway is a stop the auditor's keyboard
	   never made, so it is dropped and the real one kept; a frame the Scanner
	   could not inject into never reports, so its doorway stays and the
	   recording shows honestly that focus went into a frame. The two relays
	   race — a doorway and the stop it leads to are recorded in different
	   frames and travel independently — so the drop is applied whichever of
	   the pair arrives second. Focus reaching a control two frames down leaves
	   one doorway per browsing context it passed through, so a run of doorways
	   gives way together — but only ever one per recording frame. A second
	   doorway from the SAME document is a second entry: a frame the keyboard
	   went into and came back out of without the Scanner seeing inside, and
	   that one stays.

	   Known limit, in one direction only. Moving focus straight from one frame
	   into a sibling frame is silent in the document that hosts them both —
	   Chromium fires no event there and swaps document.activeElement between
	   the two frame elements — so a doorway into a frame the Scanner cannot
	   see inside is given up when the very next stop comes from a different
	   frame with no page content in between. The recording then looks the way
	   it did before doorways existed. The direction that would be worse never
	   happens: a frame that reports its own stops reports the FIRST of them
	   before any other focus can intervene, so no doorway is ever left
	   standing beside the stop it leads to. */
	function adoptStop(stop) {
		const sequence = recorder.sequence;
		let index = sequence.length;
		/* A doorway and the first stop inside the frame it opens are one focus
		   move, so they routinely share a millisecond. The doorway is the
		   earlier of the two by construction — the parent sees focus leave
		   before the child sees it arrive — so on a tie it sorts ahead of any
		   stop from another frame, whichever of them reached the aggregator
		   first. Without that, a doorway arriving second appended itself after
		   the stop it leads to and stayed there as a stop the keyboard never
		   made. */
		while (index > 0) {
			const previous = sequence[index - 1];
			const sortsAfter = previous.at > stop.at
				|| (stop.frameEntry && previous.at === stop.at && previous.frame !== stop.frame);
			if (!sortsAfter) break;
			index -= 1;
		}
		const appended = index === sequence.length;
		// The doorway arrived after the stop inside the frame: the newcomer
		// itself is the phantom, so nothing joins the sequence at all.
		const follower = index < sequence.length ? sequence[index] : null;
		if (stop.frameEntry && follower && follower.frame !== stop.frame) {
			return 0;
		}
		const dropped = [];
		let openedBy = stop.frame;
		while (index > 0) {
			const before = sequence[index - 1];
			if (!before.frameEntry || before.frame === openedBy) break;
			dropped.push(before);
			openedBy = before.frame;
			sequence.splice(index - 1, 1);
			index -= 1;
		}
		sequence.splice(index, 0, stop);
		sequence.forEach((entry, position) => { entry.order = position + 1; });
		if (recordingBar.count) recordingBar.count.textContent = ScannerContent.text('tab.barCount', { count: sequence.length });
		if (appended && !dropped.length) {
			notifyPanel({ type: 'helper:tab-event', stop });
		} else {
			// The sequence shifted under stops that are already numbered: the
			// panel takes the whole list again and every frame re-labels the
			// badges it drew.
			publishRenumber(dropped);
			broadcastRecorderState();
		}
		return stop.order;
	}

	function publishRenumber(dropped) {
		const orders = {};
		recorder.sequence.forEach(entry => { orders[entry.uid] = entry.order; });
		const message = { type: 'helper:tab-renumber', orders, removed: (dropped || []).map(entry => entry.uid) };
		applyRenumber(message);
		broadcastToFrames(message);
	}

	// What `helper:tab-status` and the stop/start responses report: the whole
	// page's sequence in the top frame, this frame's own stops elsewhere
	// (nothing asks a child frame for them, but an honest answer beats a
	// misleading one).
	function sequenceStops() {
		return IS_TOP_FRAME ? recorder.sequence : recorder.stops;
	}

	/* Put a freshly recorded stop into the page's one sequence and badge it.
	   The top frame knows the number immediately; a child frame learns it
	   from the aggregator's reply and badges its own document then. A relay
	   that cannot reach the aggregator is retried once before the stop is
	   left unbadged. */
	function publishStop(stop) {
		if (IS_TOP_FRAME) {
			// A doorway the aggregator refused is not in the sequence, so it
			// gets no badge and no number.
			const order = adoptStop(stop);
			if (order > 0) drawStopBadge(stop.rect, order, stop.uid, stop);
			return;
		}
		queueRelay(async () => {
			for (let attempt = 0; attempt < 2; attempt += 1) {
				try {
					const reply = await relayToTopFrame({ type: 'helper:tab-adopt', stop });
					if (reply && reply.dropped) return;
					if (reply && typeof reply.order === 'number' && reply.order > 0) {
						drawStopBadge(stop.rect, reply.order, stop.uid, stop);
						return;
					}
				} catch (err) { /* the worker may be waking — try once more */ }
			}
		});
	}

	/* Late knowledge about a stop (focus visibility, the 3.2.1 signals, the
	   2.4.11 obscured measurement). The panel keys these by uid, so a child
	   frame's update reaches it whatever the stop's number turned out to be;
	   the aggregate copy is patched too, so a panel reopened later restores
	   the same evidence. */
	function applyStopUpdate(stop, fields) {
		Object.keys(fields).forEach(key => { stop[key] = fields[key]; });
		paintBadge(recorder.badges.get(stop.uid));
		if (IS_TOP_FRAME) {
			notifyPanel(Object.assign({ type: 'helper:tab-update', uid: stop.uid, order: stop.order }, fields));
			return;
		}
		queueRelay(() => relayToTopFrame({ type: 'helper:tab-stop-update', uid: stop.uid, fields })
			.catch(() => { /* the aggregate keeps the stop without this signal */ }));
	}

	// The top frame's side of a child's update relay.
	function adoptStopUpdate(uid, fields) {
		const stop = recorder.sequence.find(entry => entry && entry.uid === uid);
		if (!stop) return { ok: false };
		Object.keys(fields || {}).forEach(key => { stop[key] = fields[key]; });
		notifyPanel(Object.assign({ type: 'helper:tab-update', uid, order: stop.order }, fields));
		return { ok: true };
	}

	/* Resolve everything about the PREVIOUS stop that can only be known once
	   focus has moved on (or recording stops): the focus-visibility
	   heuristic (computed style re-read now it is unfocused, compared with
	   the focused snapshot) plus the WCAG 3.2.1 on-focus context signals —
	   whether the URL changed, or a large number of DOM nodes were added/
	   removed, while that element held focus. No difference/no change means
	   nothing to flag (advisory — animations and page scripts can fool
	   this); each signal is measured independently so one failing does not
	   block the others. */
	function resolvePendingStop() {
		const pending = recorder.pending;
		recorder.pending = null;
		if (!pending) return;
		const stop = pending.stop;
		if (!stop) return;
		const fields = {};
		// An element that still holds focus (the last stop when recording
		// stops) has no unfocused style to compare, so it stays unmeasured
		// rather than reading as an element with no visible focus.
		if (pending.element.isConnected && stop.focusStyleChanged === null && pending.element !== document.activeElement) {
			try {
				fields.focusStyleChanged = styleSnapshot(pending.element) !== pending.focusedStyle;
			} catch (err) { /* style unmeasurable — leave null */ }
		}
		if (stop.urlChanged === null) {
			try {
				fields.urlChanged = location.href !== pending.href;
			} catch (err) { /* leave null */ }
		}
		if (stop.domChanged === null) {
			try {
				fields.domChanged = recorder.mutationCount > DOM_CHANGE_NODE_THRESHOLD;
			} catch (err) { /* leave null */ }
		}
		if (Object.keys(fields).length) applyStopUpdate(stop, fields);
	}

	// An element that hosts another browsing context: the stop it produces in
	// THIS document is the doorway into a frame, not the control the auditor
	// reached (see adoptStop).
	function isFrameElement(el) {
		const tag = el && el.tagName ? el.tagName.toUpperCase() : '';
		return tag === 'IFRAME' || tag === 'FRAME';
	}

	/* Record one stop for `el` in this document, whatever moved focus there.
	   `at` is stamped by the caller at the instant the browser signalled the
	   move, because that instant — not the instant this handler happens to
	   run — is what orders the page's one sequence. */
	function recordStop(el, at, frameEntry) {
		resolvePendingStop();
		const rect = pageRect(el);
		const backwards = !!(recorder.lastElement && recorder.lastElement.isConnected
			&& (recorder.lastElement.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING));
		// Focus that comes back after leaving the document, or that wraps
		// from the last tab stop round to the first, lands wherever the
		// browser puts it: that move is not part of the page's focus order.
		const returnedFromOutside = !!recorder.lastElement
			&& (recorder.focusLeft || (backwards && isFocusWrap(recorder.lastElement, el)));
		recorder.focusLeft = false;
		const domBackwards = backwards && !returnedFromOutside;
		// WCAG 3.2.1: focus that moved with no recent Tab/arrow/Enter/Space
		// or pointerdown behind it was not requested by the user.
		const unrequestedFocus = (Date.now() - recorder.lastIntentAt) > UNREQUESTED_FOCUS_WINDOW_MS;
		recorder.localCount += 1;
		const stop = {
			// Identity that survives the trip between frames and the panel:
			// the sequence number is decided by the aggregator and can shift,
			// the uid never does.
			uid: `${FRAME_TOKEN}:${recorder.localCount}`,
			frame: FRAME_TOKEN,
			at,
			frameEntry: !!frameEntry || isFrameElement(el),
			order: 0,
			selector: cssPath(el),
			tag: el.tagName.toLowerCase(),
			role: el.getAttribute('role') || '',
			type: el.getAttribute('type') || '',
			name: accessibleName(el),
			rect,
			focusStyleChanged: null,
			focusPixelChange: null,
			domBackwards,
			returnedFromOutside,
			html: snippetOf(el),
			obscured: null,
			urlChanged: null,
			domChanged: null,
			unrequestedFocus,
		};
		recorder.stops.push(stop);
		recorder.elements.set(stop.uid, el);
		recorder.lastElement = el;
		recorder.pending = { element: el, stop, focusedStyle: styleSnapshot(el), href: location.href };
		recorder.mutationCount = 0;
		publishStop(stop);
		scheduleObscuredMeasurement(el, stop);
		wantFocusPicture(stop);
	}

	/* ---- Focus pictures ----
	   Whether a stop shows focus, read from the screen: computed styles miss
	   an indicator drawn by a pseudo-element or on an ancestor. Once focus
	   has rested on a stop, the top frame asks the worker for a picture of
	   the viewport. That picture is also the unfocused one for the earlier
	   stops photographed with focus on them, and the worker compares each
	   stop's box, grown a little, between its two pictures. Focus is never
	   moved to take a picture: the auditor's next key press is what takes
	   focus off a stop. A stop in a child frame is in that frame's
	   coordinates, so it keeps the style reading alone. */
	const FOCUS_PICTURE_SETTLE_MS = 250;
	const FOCUS_PICTURE_AWAITING_CAP = 6;
	const focusPictures = { timer: 0, busy: false, again: false, next: null, awaiting: [] };

	function resetFocusPictures() {
		if (focusPictures.timer) clearTimeout(focusPictures.timer);
		focusPictures.timer = 0;
		focusPictures.again = false;
		focusPictures.next = null;
		focusPictures.awaiting = [];
	}

	// A doorway is no control of its own, but focus leaving through it takes
	// focus off the stops before it, so it still asks for a picture.
	function wantFocusPicture(stop) {
		if (!IS_TOP_FRAME) return;
		focusPictures.next = stop.frameEntry ? null : stop;
		if (focusPictures.timer) clearTimeout(focusPictures.timer);
		focusPictures.timer = setTimeout(takeFocusPicture, FOCUS_PICTURE_SETTLE_MS);
	}

	async function takeFocusPicture() {
		focusPictures.timer = 0;
		if (!recorder.active || (!focusPictures.next && !focusPictures.awaiting.length)) return;
		if (focusPictures.busy) { focusPictures.again = true; return; }
		focusPictures.busy = true;
		const generation = recorder.generation;
		let reply = null;
		try { reply = await sendToWorker({ type: 'scanner:focus-picture' }); } catch (err) { reply = null; }
		focusPictures.busy = false;
		if (generation !== recorder.generation) return;
		if (reply && reply.ok) applyFocusPicture(reply);
		if (focusPictures.again) {
			focusPictures.again = false;
			if (!focusPictures.timer) focusPictures.timer = setTimeout(takeFocusPicture, 0);
		}
	}

	function applyFocusPicture(reply) {
		const results = reply.results || {};
		focusPictures.awaiting = focusPictures.awaiting.filter(stop => {
			if (!Object.prototype.hasOwnProperty.call(results, stop.uid)) return true;
			const value = results[stop.uid];
			if (value === true || value === false) applyStopUpdate(stop, { focusPixelChange: value });
			return false;
		});
		const next = focusPictures.next;
		if (reply.taken && next && next.uid === reply.taken) {
			focusPictures.awaiting.push(next);
			focusPictures.next = null;
			while (focusPictures.awaiting.length > FOCUS_PICTURE_AWAITING_CAP) focusPictures.awaiting.shift();
		}
	}

	// A caret blinks, so a text field can look the same in two pictures.
	function isTextEntry(el) {
		if (!el || !el.tagName) return false;
		if (el.isContentEditable) return true;
		const tag = el.tagName.toUpperCase();
		if (tag === 'TEXTAREA') return true;
		if (tag !== 'INPUT') return false;
		return !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'range', 'color', 'file'].includes(String(el.type || '').toLowerCase());
	}

	function viewportRect(el) {
		const r = el.getBoundingClientRect();
		return { x: r.left, y: r.top, width: r.width, height: r.height };
	}

	// The stop the next picture shows with focus on it, while it still has
	// focus and the page holds the keyboard.
	function focusPictureSubject() {
		const next = focusPictures.next;
		const el = next ? recorder.elements.get(next.uid) : null;
		return el && el.isConnected && el === document.activeElement && document.hasFocus() ? { stop: next, el } : null;
	}

	function focusPictureMarks() {
		const marks = [];
		const add = node => {
			if (!node || !node.isConnected || !node.getClientRects().length) return;
			marks.push(viewportRect(node));
		};
		recorder.badges.forEach(entry => { if (!entry.hidden) add(entry.el); });
		const path = recorder.svg && recorder.svg.querySelector('polyline');
		if (path?.points?.numberOfItems > 1) {
			const origin = viewportRect(recorder.svg);
			for (let i = 1; i < path.points.numberOfItems; i++) {
				const from = path.points.getItem(i - 1);
				const to = path.points.getItem(i);
				marks.push({
					x: origin.x + Math.min(from.x, to.x), y: origin.y + Math.min(from.y, to.y),
					width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y),
				});
			}
		}
		const root = document.getElementById(OVERLAY_ID);
		for (const node of (root ? root.children : [])) {
			if (node === recorder.badgeLayer || node === recorder.svg) continue;
			add(node);
			node.querySelectorAll('*').forEach(add);
		}
		ScannerHelpers.OWN_NODE_IDS.filter(id => id !== OVERLAY_ID).forEach(id => add(document.getElementById(id)));
		// A child frame paints its own marks in its own viewport.
		const frames = queryAllWithOpenShadow(document, 'iframe, frame').filter(frame => frame.contentWindow);
		if (frames.length < window.frames.length) return [{ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }];
		frames.forEach(add);
		return marks;
	}

	function holdForFocusPicture() {
		if (!IS_TOP_FRAME || !recorder.active) return { ok: false };
		const subject = focusPictureSubject();
		const active = document.activeElement;
		focusPictures.awaiting = focusPictures.awaiting.filter(stop => {
			const el = recorder.elements.get(stop.uid);
			return !!el && el.isConnected;
		});
		const awaiting = focusPictures.awaiting
			.map(stop => ({ stop, el: recorder.elements.get(stop.uid) }))
			.filter(item => item.el !== active)
			.map(item => ({ uid: item.stop.uid, rect: viewportRect(item.el), textEntry: isTextEntry(item.el) }));
		const held = {
			ok: true,
			serial: recorder.localCount,
			generation: recorder.generation,
			viewport: { width: window.innerWidth, height: window.innerHeight },
			focused: subject ? { uid: subject.stop.uid, rect: viewportRect(subject.el) } : null,
			awaiting,
			marks: focusPictureMarks(),
		};
		return held;
	}

	function releaseFocusPicture() {
		const subject = focusPictureSubject();
		return {
			ok: true,
			serial: recorder.localCount,
			generation: recorder.generation,
			focused: subject ? subject.stop.uid : null,
			viewport: { width: window.innerWidth, height: window.innerHeight },
			marks: focusPictureMarks(),
		};
	}

	// Whether `from` is the last tabbable element in this document and `to`
	// the first: the move a Tab from the end of the page wraps round to.
	function isFocusWrap(from, to) {
		try {
			const list = Array.from(document.querySelectorAll(TABBABLE_SELECTOR)).filter(el => {
				if (ownNode(el) || el.disabled) return false;
				const tabindex = el.getAttribute('tabindex');
				if (tabindex !== null && Number(tabindex) < 0) return false;
				return el === from || el === to || isVisible(el);
			});
			return list.length > 1 && list[0] === to && list[list.length - 1] === from;
		} catch (err) {
			return false;
		}
	}

	/* Focus leaving this document. A blur that leaves a child frame element
	   in activeElement is focus entering that frame (onFrameEntry records
	   it); every other blur means focus went somewhere outside the page. */
	function onWindowLeave(event) {
		if (!recorder.active) return;
		// The capturing listener also hears every element's own blur as focus
		// moves between stops; only the window's blur means leaving.
		if (!event || event.target !== window) return;
		if (isFrameElement(document.activeElement)) return;
		recorder.focusLeft = true;
		// Focus going to the browser takes it off the last stop, which can
		// then be photographed without it.
		if (IS_TOP_FRAME && focusPictures.awaiting.length) {
			focusPictures.next = null;
			if (focusPictures.timer) clearTimeout(focusPictures.timer);
			focusPictures.timer = setTimeout(takeFocusPicture, FOCUS_PICTURE_SETTLE_MS);
		}
	}

	function onFocusIn(event) {
		if (!recorder.active) return;
		const el = event.target;
		if (!(el instanceof Element) || ownNode(el) || el === document.body || el === document.documentElement) return;
		recordStop(el, Date.now(), false);
	}

	/* The doorway into a child frame.

	   Chromium fires no focus or focusin on the frame element when focus
	   crosses into the browsing context it hosts — the only thing this
	   document sees is its own window losing focus with `document.activeElement`
	   already moved to the frame element. Without this watcher a frame the
	   Scanner cannot instrument (one added after recording started, or one it
	   was refused injection into) takes the auditor's keyboard through stops
	   that never reach the recording at all, and the sequence closes over the
	   gap as though focus had never left this document.

	   A frame element that is itself a tab stop — one whose content holds
	   nothing focusable — reaches the recording the same way, and for the same
	   reason: it, too, fires no focusin anywhere.

	   The window blur that carries a frame element in `document.activeElement`
	   is the entry; every other blur (focus leaving the page, or leaving this
	   frame for an ancestor) leaves activeElement on the body or the element
	   that had focus, and records nothing. A frame element in activeElement
	   means focus is already inside that frame, which means this window is
	   already blurred and cannot blur again — so losing the page's focus later
	   cannot invent an entry. Repeats for the frame already recorded are
	   ignored too, so one entry is one stop. */
	function onFrameEntry() {
		if (!recorder.active) return;
		const at = Date.now();
		const el = document.activeElement;
		if (!isFrameElement(el) || ownNode(el) || el === recorder.lastElement) return;
		recordStop(el, at, true);
	}

	// Every start/stop is broadcast so panel and worker mirror the recorder's
	// true state, whichever surface drove the change (the toggle
	// shortcut runs in the worker with the panel closed). Only the top frame
	// broadcasts: it holds the page's whole sequence, and a child frame's
	// partial list would overwrite it in the panel.
	function broadcastRecorderState() {
		if (!IS_TOP_FRAME) return;
		notifyPanel({ type: 'helper:tab-recording', recording: recorder.active, explicit: recorder.explicit, recordingId, stops: recorder.sequence });
	}

	/* ---- The recording bar ----
	   While a recording runs, the page itself always offers the way out: a
	   small bar fixed to the bottom of the viewport with a Stop recording
	   button and the stop shortcut written beside it. Starting from the side
	   panel closes the panel, so without the bar nothing on screen would say
	   how to stop. Top frame only — one bar per page.

	   The bar lives in its own shadow root (page styles cannot reach it) and
	   is registered as an own-node, so focus landing on it is never recorded
	   as a stop. Its button stays out of the sequential focus order
	   (tabindex -1) for the same reason the on-page card's controls do: a
	   Tab walk through the page must meet only the page. It stays operable by
	   pointer, by the shortcut, and through a screen reader's virtual cursor,
	   and its status line is a polite live region, so starting and stopping
	   are both announced. After a stop the bar names what happens next and
	   offers Close; clearing the page overlay removes it too. */
	let recorderKey;
	const recordingBar = { host: null, status: null, button: null, hint: null, announceTimer: 0 };
	let barConcealDepth = 0;

	function updateRecordingKeyHint() {
		if (!recordingBar.hint) return;
		const key = recorderKey ?? ScannerKeyboard.RECORDING_STOP;
		recordingBar.hint.hidden = !key || !recorder.active;
		recordingBar.hint.replaceChildren();
		recordingBar.button.removeAttribute('aria-keyshortcuts');
		if (!key || !recorder.active) return;
		recordingBar.hint.append(ScannerPalette.keyCap(document, key));
		recordingBar.button.setAttribute('aria-keyshortcuts', ScannerKeyboard.ariaChord(key));
	}

	sendToWorker({ type: 'scanner:recorder-key-get' }).then(reply => {
		if (recorderKey === undefined && reply?.ok) recorderKey = reply.key;
		updateRecordingKeyHint();
	}).catch(() => {});

	function requestRecorderStop() {
		// Every frame stops through the worker, which reaches all of them and
		// opens the side panel from the same key press or click.
		sendToWorker({ type: 'scanner:tab-recorder-stop', openPanel: true }).catch(() => {
			// The worker could not be reached: stop this document at least,
			// so the auditor is never left with a recording they cannot end.
			if (recorder.active) stopRecorder();
		});
	}

	function onStopChord(event) {
		if (!recorder.active || !ScannerKeyboard.isRecordingStop(event, recorderKey ?? ScannerKeyboard.RECORDING_STOP)) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (!event.repeat) requestRecorderStop();
	}

	function onRecordingBarClick() {
		if (recorder.active) requestRecorderStop();
		else removeRecordingBar();
	}

	function buildRecordingBar() {
		const host = document.createElement('div');
		host.id = RECORDING_BAR_ID;
		styleBlock(host, {
			'position': 'fixed', 'left': '50%', 'bottom': '16px', 'transform': 'translateX(-50%)',
			'z-index': Z_INDEX, 'width': '340px', 'max-width': 'calc(100vw - 32px)', 'margin': '0', 'padding': '0',
			'display': 'block', 'pointer-events': 'auto',
		});
		const shadow = host.attachShadow({ mode: 'open' });
		const style = document.createElement('style');
		style.textContent = `
			:host { all: initial; }
			.bar { box-sizing: border-box; overflow-wrap: anywhere;
				padding: 12px; border-radius: 10px; border: 2px solid ${ScannerPalette.overlayInverseText};
				outline: 1px solid ${ScannerPalette.recorderInk};
				background: ${ScannerPalette.recorderInk}; color: ${ScannerPalette.badgeText};
				box-shadow: 0 2px 8px ${ScannerPalette.overlayShadow};
				font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; font-size: 16px; line-height: 1.4; }
			.row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
			.row + .row { margin-top: 12px; }
			.status { margin: 0; font-weight: 700; }
			.hint { margin: 0 0 0 auto; min-width: 0; }
			${ScannerPalette.keyCapCSS(ScannerPalette.cardLight)}
			kbd { border-bottom-width: 3px; padding-block: 2px; }
			button { font: inherit; font-weight: 700; min-height: 44px; padding: 4px 12px; border-radius: 10px; cursor: pointer;
				background: ${ScannerPalette.overlayBg}; color: ${ScannerPalette.overlayText}; border: 2px solid ${ScannerPalette.overlayBorder}; }
			button:focus { outline: 3px solid ${ScannerPalette.cardDark.ring}; outline-offset: 2px; }
			[hidden] { display: none; }
		`;
		const bar = document.createElement('div');
		bar.className = 'bar';
		bar.setAttribute('role', 'region');
		bar.setAttribute('aria-label', 'Tab-stop recording');
		const status = document.createElement('p');
		status.className = 'status';
		const count = document.createElement('span');
		count.hidden = true;
		status.setAttribute('role', 'status');
		status.setAttribute('aria-live', 'polite');
		const hint = document.createElement('p');
		hint.className = 'hint';
		const button = document.createElement('button');
		button.type = 'button';
		button.tabIndex = -1;
		button.setAttribute('data-a11y-recording-bar-action', '');
		button.addEventListener('click', onRecordingBarClick);
		const heading = document.createElement('div');
		const controls = document.createElement('div');
		heading.className = controls.className = 'row';
		heading.append(status, count);
		controls.append(button, hint);
		bar.append(heading, controls);
		style.setAttribute(OWN_MARKER_ATTRIBUTE, '');
		bar.setAttribute(OWN_MARKER_ATTRIBUTE, '');
		shadow.appendChild(style);
		shadow.appendChild(bar);
		recordingBar.host = host;
		recordingBar.status = status;
		recordingBar.count = count;
		recordingBar.button = button;
		recordingBar.hint = hint;
		document.documentElement.appendChild(host);
	}

	/* The live region exists before its words arrive, so the change is
	   announced; a region created with its text already in it often is not. */
	function setRecordingBarStatus(text) {
		if (recordingBar.announceTimer) clearTimeout(recordingBar.announceTimer);
		recordingBar.status.textContent = '';
		recordingBar.announceTimer = setTimeout(() => {
			recordingBar.announceTimer = 0;
			if (recordingBar.status) recordingBar.status.textContent = text;
		}, 120);
	}

	function showRecordingBar(state, count) {
		if (!IS_TOP_FRAME) return;
		if (!recordingBar.host || !recordingBar.host.isConnected) buildRecordingBar();
		recordingBar.host.setAttribute('data-state', state);
		recordingBar.count.hidden = state !== 'recording';
		recordingBar.count.textContent = ScannerContent.text('tab.barCount', { count: sequenceStops().length });
		if (state === 'recording') {
			recordingBar.button.textContent = 'Stop recording';
			setRecordingBarStatus(ScannerContent.text('tab.recording'));
		} else {
			const stops = `${count} tab stop${count === 1 ? '' : 's'}`;
			recordingBar.button.textContent = 'Close';
			setRecordingBarStatus(`Recording stopped – ${stops} recorded. Review them in the Auditpad Scanner panel.`);
		}
		updateRecordingKeyHint();
	}

	function removeRecordingBar() {
		barConcealDepth = 0;
		if (recordingBar.announceTimer) clearTimeout(recordingBar.announceTimer);
		if (recordingBar.host && recordingBar.host.isConnected) recordingBar.host.remove();
		recordingBar.host = null;
		recordingBar.status = null;
		recordingBar.count = null;
		recordingBar.button = null;
		recordingBar.hint = null;
		recordingBar.announceTimer = 0;
	}

	/* Evidence screenshots show the page, never the Scanner's own controls.
	   Opacity, not visibility, so the Stop button keeps focus while a
	   picture is taken. */
	function concealRecordingBar(concealed) {
		if (concealed) {
			barConcealDepth += 1;
			if (recordingBar.host) recordingBar.host.style.setProperty('opacity', '0', 'important');
			return;
		}
		if (barConcealDepth > 0) barConcealDepth -= 1;
		if (barConcealDepth === 0 && recordingBar.host) recordingBar.host.style.removeProperty('opacity');
	}

	/* An explicit start is the announced action —
	   button or shortcut. It restarts a recording already in progress (the
	   announced behaviour is a clean walk from the top); a start without
	   the explicit flag only ever adopts one.

	   What the page half can and cannot do: no extension API moves system
	   keyboard focus from the side panel into the host page
	   (w3c/webextensions#693 is open). There is no direct route, but the
	   outcome is within reach: the worker gets there indirectly
	   by closing the panel and re-activating the audit tab, which hands the
	   keyboard to the tab's web contents (see the focus-handover block in
	   background/service-worker.js). None of that is the page half's to do —
	   from here the auditor still arrives on their own. What this CAN do is
	   reset the page's sequential
	   focus navigation starting point, so the auditor's first Tab after
	   reaching the page lands on the page's first tab stop rather than
	   wherever focus was left. Scrolling to the top, focusing the body
	   under a temporary tabindex="-1" and then dropping that attribute
	   again does exactly that: the starting point moves to the top of the
	   document, the body is not left keyboard-focusable, and nothing is
	   injected into the page. The body is excluded from recording by
	   onFocusIn, so the reset records no stop. */
	function resetPageTabStart() {
		try {
			window.scrollTo(0, 0);
			const body = document.body;
			if (!body) return;
			body.setAttribute('tabindex', '-1');
			body.focus({ preventScroll: true });
			body.removeAttribute('tabindex');
		} catch (err) { /* the reset is best effort */ }
	}

	// Whether the page itself holds system keyboard focus. The panel needs
	// this because the recorder can be started from the panel, where the
	// page has no focus and no Tab will reach it until the auditor does.
	function notifyPageFocus() {
		notifyPanel({ type: 'helper:page-focus', focused: document.hasFocus() });
	}

	let recorderStartElement = null;
	let recordingSerial = 0;
	let recordingId = '';

	function startRecorder(opts) {
		const explicit = !!(opts && opts.explicit);
		if (recorder.active && !explicit) return { ok: true, alreadyRecording: true, explicit: recorder.explicit, recordingId, stops: sequenceStops(), pageHasFocus: document.hasFocus() };
		const startElement = IS_TOP_FRAME && opts?.picked ? recorderStartElement : null;
		if (IS_TOP_FRAME && opts?.picked && !startElement?.isConnected) return { ok: false, error: ScannerContent.text('tab.pickLost') };
		if (IS_TOP_FRAME && inspect.picking?.onPicked) stopPicking(false);
		if (IS_TOP_FRAME) recordingId = `${FRAME_TOKEN}-${++recordingSerial}`;
		recorderStartElement = null;
		recorder.active = true;
		recorder.explicit = explicit || recorder.explicit;
		recorder.generation += 1;
		recorder.stops = [];
		recorder.sequence = [];
		recorder.elements = new Map();
		recorder.localCount = 0;
		recorder.lastElement = null;
		recorder.focusLeft = false;
		recorder.pending = null;
		recorder.mutationCount = 0;
		recorder.lastIntentAt = 0;
		resetFocusPictures();
		clearOverlay();
		recorder.svg = null;
		recorder.badgeLayer = null;
		ensureRecorderLayers();
		document.addEventListener('focusin', onFocusIn, true);
		document.addEventListener('keydown', onIntentKeydown, true);
		document.addEventListener('pointerdown', onIntentPointerdown, true);
		// The stop shortcut works wherever focus is, including inside a frame.
		window.addEventListener('keydown', onStopChord, true);
		// Every frame watches its own doorways: focus can pass into a child
		// frame from any depth, and only the document that hosts the frame
		// element ever sees it happen.
		window.addEventListener('blur', onFrameEntry, true);
		window.addEventListener('blur', onWindowLeave, true);
		// The panel cannot see whether the page holds system focus, so the
		// page half reports every handover for as long as it is recording.
		// One watcher per page: system focus belongs to the tab, and a child
		// frame reporting its own document's focus would contradict it.
		if (IS_TOP_FRAME) {
			window.addEventListener('focus', notifyPageFocus, true);
			window.addEventListener('blur', notifyPageFocus, true);
		}
		// An explicit restart while already recording must not leave the old
		// observer counting alongside the new one.
		if (recorder.mutationObserver) {
			try { recorder.mutationObserver.disconnect(); } catch (err) { /* already gone */ }
			recorder.mutationObserver = null;
		}
		try {
			recorder.mutationObserver = new MutationObserver(onDomMutation);
			recorder.mutationObserver.observe(document.documentElement, { childList: true, subtree: true });
		} catch (err) { recorder.mutationObserver = null; }
		// The sequential-focus starting point belongs to the page as a whole:
		// only the top frame moves it, and a child frame scrolling itself to
		// the top would move content under the auditor for nothing.
		if (explicit && IS_TOP_FRAME && opts && opts.resetPageTabStart) resetPageTabStart();
		if (startElement) {
			recorder.lastIntentAt = Date.now();
			startElement.focus();
			if (!recorder.stops.length && startElement.getRootNode().activeElement === startElement) recordStop(startElement, Date.now(), false);
			if (!recorder.stops.length) {
				stopRecorder();
				return { ok: false, error: ScannerContent.text('tab.pickLost') };
			}
		}
		showRecordingBar('recording');
		broadcastRecorderState();
		return { ok: true, explicit: recorder.explicit, recordingId, stops: sequenceStops(), pageHasFocus: document.hasFocus() };
	}

	function stopRecorder() {
		const wasActive = recorder.active;
		document.removeEventListener('focusin', onFocusIn, true);
		document.removeEventListener('keydown', onIntentKeydown, true);
		document.removeEventListener('pointerdown', onIntentPointerdown, true);
		window.removeEventListener('keydown', onStopChord, true);
		window.removeEventListener('blur', onFrameEntry, true);
		window.removeEventListener('blur', onWindowLeave, true);
		window.removeEventListener('focus', notifyPageFocus, true);
		window.removeEventListener('blur', notifyPageFocus, true);
		if (recorder.mutationObserver) {
			try { recorder.mutationObserver.disconnect(); } catch (err) { /* already gone */ }
			recorder.mutationObserver = null;
		}
		recorder.active = false;
		recorder.explicit = false;
		recorder.generation += 1;
		resolvePendingStop();
		resetFocusPictures();
		if (IS_TOP_FRAME && wasActive) sendToWorker({ type: 'scanner:focus-picture-drop' }).catch(() => { /* the worker frees them with the tab */ });
		if (wasActive) showRecordingBar('stopped', sequenceStops().length);
		broadcastRecorderState();
		return { ok: true, recordingId, stops: sequenceStops() };
	}

	// ---- Tabbable census ----
	// The "expected" side of the expected-vs-actual diff: every element that
	// is currently keyboard-tabbable, read-only. Matching against recorded
	// stops happens in shared logic (ScannerHelpers.expectedVsActual).

	const TABBABLE_SELECTOR = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, area[href], iframe, [tabindex], [contenteditable="true"]';
	const TABBABLE_CAP = 400;

	function collectTabbables() {
		const seen = new Set();
		const tabbables = [];
		let total = 0;
		queryAllWithOpenShadow(document, TABBABLE_SELECTOR).forEach(el => {
			if (ownNode(el) || seen.has(el)) return;
			seen.add(el);
			// A frame element is a doorway, not a control: the recorder now
			// keeps the stops from inside the frame instead of the frame
			// itself, so counting it here would report it as never reached.
			if (isFrameElement(el)) return;
			const tabindex = el.getAttribute('tabindex');
			if (tabindex !== null && Number(tabindex) < 0) return;
			if (el.disabled) return;
			if (!isVisible(el)) return;
			total += 1;
			if (tabbables.length >= TABBABLE_CAP) return;
			// The recorder sees focus at the host of a component, so the
			// selector that matches a recorded stop is the host's; `path`
			// reaches the element itself for showing it.
			tabbables.push({
				selector: targetCssPath(el),
				path: deepPath(el),
				inShadow: !!(el.getRootNode && el.getRootNode().host),
				tag: el.tagName.toLowerCase(),
				role: el.getAttribute('role') || '',
				type: el.getAttribute('type') || '',
				name: accessibleName(el),
				html: snippetOf(el, 120),
			});
		});
		return { ok: true, tabbables, total, truncated: total > tabbables.length, unreadComponents: countUnreadComponents() };
	}

	// ---- Structure collection (headings and landmarks) ----

	const LANDMARK_ROLE_SELECTOR = '[role="banner"], [role="navigation"], [role="main"], [role="complementary"], [role="contentinfo"], [role="search"], [role="form"], [role="region"]';
	const IMPLICIT_LANDMARKS = [
		{ selector: 'main', role: 'main' },
		{ selector: 'nav', role: 'navigation' },
		{ selector: 'aside', role: 'complementary' },
		{ selector: 'search', role: 'search' },
	];

	function collectStructure() {
		const headings = [];
		let order = 0;
		queryAllWithOpenShadow(document, 'h1, h2, h3, h4, h5, h6, [role="heading"]').forEach(el => {
			if (ownNode(el)) return;
			const tagMatch = /^H([1-6])$/.exec(el.tagName);
			const level = tagMatch ? Number(tagMatch[1]) : Math.min(6, Math.max(1, Number(el.getAttribute('aria-level')) || 2));
			order += 1;
			headings.push({
				selector: deepPath(el),
				level,
				text: accessibleName(el),
				hidden: !isVisible(el),
				exposed: !hiddenFromEveryone(el),
				order,
			});
		});

		const landmarkEls = new Map();
		queryAllWithOpenShadow(document, LANDMARK_ROLE_SELECTOR).forEach(el => {
			if (ownNode(el)) return;
			landmarkEls.set(el, el.getAttribute('role'));
		});
		IMPLICIT_LANDMARKS.forEach(({ selector, role }) => {
			queryAllWithOpenShadow(document, selector).forEach(el => {
				if (ownNode(el) || landmarkEls.has(el)) return;
				landmarkEls.set(el, role);
			});
		});
		queryAllWithOpenShadow(document, 'header, footer').forEach(el => {
			if (ownNode(el) || landmarkEls.has(el)) return;
			if (closestAcrossShadow(el, 'article, aside, main, nav, section')) return;
			landmarkEls.set(el, el.tagName === 'HEADER' ? 'banner' : 'contentinfo');
		});
		// form/section count as landmarks only when they have an accessible name.
		queryAllWithOpenShadow(document, 'form, section').forEach(el => {
			if (ownNode(el) || landmarkEls.has(el)) return;
			if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) {
				landmarkEls.set(el, el.tagName === 'FORM' ? 'form' : 'region');
			}
		});

		let landmarkOrder = 0;
		const landmarks = [];
		landmarkEls.forEach((role, el) => {
			landmarkOrder += 1;
			landmarks.push({
				selector: deepPath(el),
				role,
				label: (el.getAttribute('aria-label') || '').trim() || accessibleLabelledBy(el),
				exposed: !hiddenFromEveryone(el),
				order: landmarkOrder,
				element: el,
			});
		});

		// Significant text content that sits outside every landmark is skipped
		// when a screen-reader user navigates landmark to landmark.
		let outsideLandmarkCount = 0;
		const containers = Array.from(landmarkEls.keys());
		queryAllWithOpenShadow(document, 'p, li, h1, h2, h3, h4, h5, h6').forEach(el => {
			if (ownNode(el) || !isVisible(el)) return;
			if ((el.textContent || '').trim().length <= 40) return;
			if (!containers.some(container => containsAcrossShadow(container, el))) outsideLandmarkCount += 1;
		});

		const rawLandmarks = landmarks.map(l => ({ selector: l.selector, role: l.role, label: l.label, exposed: l.exposed, order: l.order }));
		const analysis = ScannerStructure.analyseStructure({ headings, landmarks: rawLandmarks, outsideLandmarkCount });
		return {
			ok: true,
			headings,
			landmarks: rawLandmarks,
			outsideLandmarkCount,
			analysis,
			outlineText: ScannerStructure.describeOutline(analysis.outline),
			readingOrder: collectReadingOrder(),
			unreadComponents: countUnreadComponents(),
		};
	}

	function accessibleLabelledBy(el) {
		const labelledBy = el.getAttribute('aria-labelledby');
		if (!labelledBy) return '';
		return labelledBy.split(/\s+/)
			.map(id => { const ref = elementById(el, id); return ref ? ref.textContent.replace(/\s+/g, ' ').trim() : ''; })
			.filter(Boolean).join(' ').slice(0, 80);
	}

	function chip(text, x, y) {
		const el = document.createElement('div');
		el.textContent = text;
		styleBlock(el, {
			'position': 'absolute', 'left': `${Math.max(0, x)}px`, 'top': `${Math.max(0, y)}px`,
			'background': ScannerPalette.badgeBg, 'color': ScannerPalette.badgeText, 'border': `2px solid ${ScannerPalette.highlightGlow}`,
			'border-radius': '999px', 'padding': '4px 8px',
			'font-family': '-apple-system, "Segoe UI", Roboto, Arial, sans-serif', 'font-size': '16px', 'font-weight': '700',
			'box-shadow': `0 1px 4px ${ScannerPalette.badgeShadow}`, 'pointer-events': 'none',
			'z-index': Z_INDEX, 'white-space': 'nowrap',
		});
		return el;
	}

	function drawStructureOverlay(kind) {
		clearOverlay();
		const root = overlayRoot();
		const data = collectStructure();
		if (kind === 'headings' || kind === 'both') {
			data.headings.filter(h => !h.hidden && h.exposed).forEach(h => {
				const el = findByPath(h.selector);
				if (!el) return;
				const rect = pageRect(el);
				const label = chip(`H${h.level}`, rect.x - 4, rect.y - 22);
				root.appendChild(label);
				anchorOverlay(el, [label], live => { if (live) moveTo(label, live.x - 4, live.y - 22); });
			});
		}
		if (kind === 'landmarks' || kind === 'both') {
			data.landmarks.filter(l => l.exposed).forEach(l => {
				const el = findByPath(l.selector);
				if (!el) return;
				const rect = pageRect(el);
				const box = document.createElement('div');
				styleBlock(box, {
					'position': 'absolute', 'left': `${rect.x}px`, 'top': `${rect.y}px`,
					'width': `${rect.width}px`, 'height': `${rect.height}px`,
					'border': `2px dashed ${annotationLook.hex}`, 'box-sizing': 'border-box',
					'forced-color-adjust': 'none', 'pointer-events': 'none', 'z-index': Z_INDEX,
				});
				root.appendChild(box);
				const label = chip(l.label ? `${l.role} – ${l.label}` : l.role, rect.x + 4, rect.y + 4);
				root.appendChild(label);
				anchorOverlay(el, [box, label], live => {
					if (!live) return;
					moveTo(box, live.x, live.y);
					box.style.setProperty('width', `${live.width}px`, 'important');
					box.style.setProperty('height', `${live.height}px`, 'important');
					moveTo(label, live.x + 4, live.y + 4);
				});
			});
		}
		return { ok: true, headingCount: data.headings.length, landmarkCount: data.landmarks.length };
	}

	// ---- Target-size scan ----

	const NATIVE_TARGET_SELECTOR = 'a[href], button, input, select, textarea, summary, area[href]';
	// A widget role makes an element a pointer target even when it takes
	// part in a roving tabindex and sits out of the tab order itself.
	const TARGET_ROLE_SELECTOR = '[role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], '
		+ '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="slider"], [role="treeitem"]';
	const TARGET_SELECTOR = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, area[href], '
		+ `${TARGET_ROLE_SELECTOR}, [tabindex]`;

	function isInlineTarget(el) {
		const display = window.getComputedStyle(el).display;
		if (!/^inline/.test(display)) return false;
		const parent = el.parentElement;
		if (!parent) return false;
		// In a sentence: the parent carries real text besides the target itself.
		for (const node of parent.childNodes) {
			if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) return true;
		}
		return false;
	}

	/* Every match under `root`, looking inside open shadow roots, in document
	   order: a component's own content follows its host, so a reading that
	   depends on order (a heading outline) is not shuffled by it. A scope with
	   no shadow host takes the browser's own query. */
	function queryAllWithOpenShadow(root, selector, cap) {
		const found = [];
		const seen = new Set();
		const full = () => !!cap && found.length >= cap;
		const take = el => {
			if (full() || ownNode(el) || seen.has(el)) return;
			seen.add(el);
			found.push(el);
		};
		const visit = scope => {
			if (!scope || !scope.querySelectorAll || full()) return;
			const all = scope.querySelectorAll('*');
			let hosts = 0;
			for (let index = 0; index < all.length; index += 1) {
				if (all[index].shadowRoot) { hosts += 1; break; }
			}
			if (!hosts) {
				scope.querySelectorAll(selector).forEach(take);
				return;
			}
			const matching = new Set(scope.querySelectorAll(selector));
			for (let index = 0; index < all.length && !full(); index += 1) {
				const el = all[index];
				if (matching.has(el)) take(el);
				if (el.shadowRoot && !ownNode(el)) visit(el.shadowRoot);
			}
		};
		visit(root);
		return found;
	}

	/* Components the page builds that these readings cannot enter: a custom
	   element whose content sits in a closed shadow root (or that has drawn
	   nothing into the light tree), counted so a reading can say it left them
	   out. Open roots are read, so they are not counted. */
	function countUnreadComponents() {
		const dom = window.chrome && chrome.dom && typeof chrome.dom.openOrClosedShadowRoot === 'function' ? chrome.dom : null;
		let count = 0;
		queryAllWithOpenShadow(document, '*').forEach(el => {
			const name = el.localName || '';
			if (name.indexOf('-') < 0 || el.shadowRoot) return;
			let closed = null;
			try {
				if (dom) closed = dom.openOrClosedShadowRoot(el);
				else if ('openOrClosedShadowRoot' in el) closed = el.openOrClosedShadowRoot;
				else if (!el.childNodes.length && window.customElements && customElements.get(name)) closed = true;
			} catch (err) { closed = null; }
			if (closed) count += 1;
		});
		return count;
	}

	function targetCssPath(el) {
		let host = el;
		while (host && host.getRootNode) {
			const root = host.getRootNode();
			if (root && root.host) host = root.host;
			else break;
		}
		return cssPath(host);
	}

	function startRuler() {
		clearOverlay();
		const root = overlayRoot();
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		styleBlock(svg, { position: 'fixed', inset: '0', width: '100%', height: '100%', 'pointer-events': 'all', cursor: 'crosshair' });
		svg.setAttribute('aria-hidden', 'true');
		const label = measurementChip('');
		label.setAttribute('aria-hidden', 'true');
		styleBlock(label, { position: 'fixed' });
		root.append(svg, label);
		let first = null;
		let measured = false;
		let point = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
		const clamp = (value, max) => Math.min(Math.max(0, value), Math.max(0, max - 1));
		const distance = () => Math.round(Math.hypot(point.x - (first?.x ?? point.x), point.y - (first?.y ?? point.y)));
		const shape = (parent, tag, attrs, styles) => {
			const node = document.createElementNS(svg.namespaceURI, tag);
			for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
			styleBlock(node, { 'forced-color-adjust': 'none', ...styles });
			parent.append(node);
			return node;
		};
		const bar = (cx, cy, dx, dy, span) => {
			const angle = Math.atan2(dy, dx) * 180 / Math.PI;
			const group = shape(svg, 'g', { transform: `translate(${cx} ${cy}) rotate(${angle})` }, {});
			const width = span || 14;
			const box = { x: -width / 2, y: -7, width, height: 14 };
			shape(group, 'rect', box, { fill: 'none', stroke: ScannerPalette.badgeText, 'stroke-width': '6px' });
			shape(group, 'rect', box, { fill: 'none', stroke: ScannerPalette.recorderInk, 'stroke-width': '2px' });
		};
		const scale = (cx, cy, dx, dy, span) => {
			const ink = ScannerPalette.recorderInk;
			const paper = ScannerPalette.badgeText;
			// Keep the numbers upright when the second point is to the left.
			const direction = dx < 0 ? -1 : 1;
			const angle = Math.atan2(dy * direction, dx * direction) * 180 / Math.PI;
			const wide = (span / 2 + 24) * Math.abs(dx) + 28 * Math.abs(dy);
			const tall = (span / 2 + 24) * Math.abs(dy) + 28 * Math.abs(dx);
			const fit = (centre, half, size) => Math.max(half, Math.min(centre, size - half));
			const place = side => {
				const x = cx + dy * side * 62;
				const y = cy - dx * side * 62;
				const left = fit(x, wide, window.innerWidth);
				const top = fit(y, tall, window.innerHeight);
				return { left, top, shift: Math.hypot(left - x, top - y) };
			};
			const above = place(direction);
			const below = place(-direction);
			const { left, top } = above.shift <= below.shift ? above : below;
			const group = shape(svg, 'g', { transform: `translate(${left} ${top}) rotate(${angle})` }, {});
			const box = { x: -span / 2 - 21, y: -24, width: span + 42, height: 48 };
			shape(group, 'rect', box, { fill: paper, stroke: paper, 'stroke-width': '6px' });
			shape(group, 'rect', box, { fill: paper, stroke: ink, 'stroke-width': '2px' });
			for (let tick = 0; tick <= span; tick += 10) {
				const x = (tick - span / 2) * direction;
				const major = tick % 50 === 0;
				shape(group, 'line', { x1: x, y1: major ? 1 : 6, x2: x, y2: 18 },
					{ 'stroke-width': major ? '2px' : '1px', stroke: ink });
				if (major) {
					const number = shape(group, 'text', { x, y: -5 }, {
						fill: ink, stroke: 'none', 'text-anchor': 'middle', font: '700 16px Arial, sans-serif',
					});
					number.textContent = String(tick);
				}
			}
		};
		const draw = () => {
			svg.replaceChildren();
			const origin = first || point;
			const span = Math.hypot(point.x - origin.x, point.y - origin.y);
			const dx = span ? (point.x - origin.x) / span : 1;
			const dy = span ? (point.y - origin.y) / span : 0;
			const cx = (point.x + origin.x) / 2;
			const cy = (point.y + origin.y) / 2;
			label.textContent = ScannerContent.text('ruler.pixels', { count: distance() });
			const width = label.offsetWidth;
			const height = label.offsetHeight;
			const short = span < width * Math.abs(dx) + height * Math.abs(dy) + 16;
			if (!short) scale(cx, cy, dx, dy, span);
			bar(cx, cy, dx, dy, span);
			const y = short ? (cy + 14 + height < window.innerHeight ? cy + 14 : cy - height - 14) : cy - height / 2;
			moveTo(label, clamp(cx - width / 2, window.innerWidth - width), clamp(y, window.innerHeight - height));
		};
		const swallow = event => { event.preventDefault(); event.stopImmediatePropagation(); };
		const move = event => { point = { x: event.clientX, y: event.clientY }; draw(); };
		const setPoint = () => {
			if (!first) { first = { ...point }; draw(); return; }
			measured = true;
			listenTo(pointer, false);
			styleBlock(svg, { 'pointer-events': 'none' });
			notifyPanel({ type: 'helper:ruler-result', pixels: distance() });
		};
		const click = event => { swallow(event); move(event); setPoint(); };
		const key = event => {
			if (event.key === 'Escape') { swallow(event); clearOverlay(); return; }
			if (measured) return;
			if (event.key === 'Enter') { swallow(event); setPoint(); return; }
			const step = event.shiftKey ? 10 : 1;
			const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
			if (!delta) return;
			swallow(event);
			point = { x: clamp(point.x + delta[0], window.innerWidth), y: clamp(point.y + delta[1], window.innerHeight) };
			draw();
		};
		// Escape stays live after the second point, until the ruler is removed.
		const pointer = [['pointermove', move], ['pointerdown', swallow], ['pointerup', swallow], ['click', click]];
		const listenTo = (listeners, on) => listeners.forEach(([type, handler]) => window[on ? 'addEventListener' : 'removeEventListener'](type, handler, true));
		listenTo([...pointer, ['keydown', key]], true);
		stopRuler = () => {
			listenTo([...pointer, ['keydown', key]], false);
			stopRuler = null;
		};
		draw();
		return { ok: true };
	}

	function measurementChip(text, x = 0, y = 0) {
		const label = chip(text, x, y);
		styleBlock(label, {
			background: ScannerPalette.recorderInk, color: ScannerPalette.badgeText,
			border: `2px solid ${ScannerPalette.badgeText}`, 'border-radius': '6px',
			'box-shadow': 'none', padding: '4px 10px', 'line-height': '1.4',
			'forced-color-adjust': 'none',
		});
		return label;
	}

	function placeTargetSizeLabels() {
		if (targetSizeLabels.length === 0) return;
		const visible = targetSizeLabels.filter(({ node }) => node.style.display !== 'none');
		const rects = visible.map(({ node, x, y }) => ({ x, y, width: node.offsetWidth, height: node.offsetHeight }));
		const right = window.scrollX + document.documentElement.clientWidth;
		const positions = ScannerTargetSize.placeDimensionLabels(rects, right);
		positions.forEach(({ x, y }, index) => moveTo(visible[index].node, x, y));
	}

	function scanTargets(drawFailures) {
		const seen = new Set();
		const records = [];
		// The evaluation hands each record's rect object back on its failure,
		// so the rect finds the element again without re-running a selector
		// that may match more than one element.
		const elementByRect = new Map();
		queryAllWithOpenShadow(document, TARGET_SELECTOR).forEach(el => {
			if (ownNode(el) || seen.has(el)) return;
			seen.add(el);
			if (el.matches('[tabindex="-1"]') && !el.matches(NATIVE_TARGET_SELECTOR) && !el.matches(TARGET_ROLE_SELECTOR)) return;
			if (el.disabled) return;
			if (!isVisible(el)) return;
			// A pointer passes through it, so it is not a target.
			if (window.getComputedStyle(el).pointerEvents === 'none') return;
			const rect = pageRect(el);
			elementByRect.set(rect, el);
			records.push({
				selector: targetCssPath(el),
				html: snippetOf(el),
				rect,
				inline: isInlineTarget(el),
				tag: el.tagName.toLowerCase(),
				role: el.getAttribute('role') || '',
				type: el.getAttribute('type') || '',
				name: accessibleName(el),
			});
		});
		const result = ScannerTargetSize.evaluateTargets(records);
		if (drawFailures) {
			clearOverlay();
			const root = overlayRoot();
			result.failures.forEach(f => {
				const box = document.createElement('div');
				styleBlock(box, {
					'position': 'absolute', 'left': `${f.rect.x - 2}px`, 'top': `${f.rect.y - 2}px`,
					'width': `${f.rect.width + 4}px`, 'height': `${f.rect.height + 4}px`,
					'border': `2px solid ${annotationLook.hex}`, 'box-shadow': `0 0 0 1px ${annotationLook.glow}`,
					'outline': `2px solid ${annotationLook.band}`, 'outline-offset': '1px', 'forced-color-adjust': 'none',
					'box-sizing': 'border-box', 'pointer-events': 'none', 'z-index': Z_INDEX,
				});
				root.appendChild(box);
				const label = { x: f.rect.x - 2, y: f.rect.y + f.rect.height + 4 };
				label.node = measurementChip(ScannerContent.text('ruler.dimensions', { width: f.width, height: f.height }), label.x, label.y);
				root.appendChild(label.node);
				targetSizeLabels.push(label);
				const el = elementByRect.get(f.rect) || (f.selector ? findByPath(f.selector) : null);
				if (el) {
					anchorOverlay(el, [box, label.node], live => {
						if (!live) return;
						moveTo(box, live.x - 2, live.y - 2);
						box.style.setProperty('width', `${live.width + 4}px`, 'important');
						box.style.setProperty('height', `${live.height + 4}px`, 'important');
						label.x = live.x - 2;
						label.y = live.y + live.height + 4;
					});
				}
			});
			placeTargetSizeLabels();
		}
		return { ok: true, result };
	}

	// ---- Text-spacing override ----

	// Elements this scan examines before it stops; the reading names the
	// number it checked and the page's total.
	const TEXT_SPACING_ELEMENT_CAP = 5000;
	let spacingShadowStyles = [];

	// Clipped text, keyed by the path that finds it again, with how many of
	// the page's elements were examined.
	function clippedTextElements() {
		const clipped = new Map();
		const all = queryAllWithOpenShadow(document.body, '*');
		const limit = Math.min(all.length, TEXT_SPACING_ELEMENT_CAP);
		for (let i = 0; i < limit; i++) {
			const el = all[i];
			if (!(el.textContent || '').trim()) continue;
			const style = window.getComputedStyle(el);
			const clipsX = /(hidden|clip)/.test(style.overflowX);
			const clipsY = /(hidden|clip)/.test(style.overflowY);
			if (!clipsX && !clipsY) continue;
			if ((clipsX && el.scrollWidth > el.clientWidth + 3) || (clipsY && el.scrollHeight > el.clientHeight + 3)) {
				clipped.set(deepPath(el), el);
			}
		}
		return { clipped, checked: limit, total: all.length };
	}

	// The override sheet is a rule of the document, which a shadow root does
	// not inherit, so each open root gets its own copy.
	function addSpacingStyles(css) {
		spacingShadowStyles = [];
		queryAllWithOpenShadow(document, '*').forEach(el => {
			if (!el.shadowRoot) return;
			const sheet = document.createElement('style');
			sheet.id = SPACING_STYLE_ID;
			sheet.textContent = css;
			el.shadowRoot.appendChild(sheet);
			spacingShadowStyles.push(sheet);
		});
	}

	async function applyTextSpacing() {
		if (document.getElementById(SPACING_STYLE_ID)) return spacingStatus();
		const before = clippedTextElements().clipped;
		const style = document.createElement('style');
		style.id = SPACING_STYLE_ID;
		style.textContent = ScannerHelpers.textSpacingCss();
		document.documentElement.appendChild(style);
		addSpacingStyles(style.textContent);
		await waitForPaint();
		// A spacing-remove arriving during the settle above takes the style
		// out from under the measurement — report it as not applied rather
		// than measuring the un-overridden page as if the override held.
		if (!document.getElementById(SPACING_STYLE_ID)) {
			return { ok: true, applied: false, issues: [], issueCount: 0 };
		}
		const reading = clippedTextElements();
		const issues = [];
		reading.clipped.forEach((el, selector) => {
			if (before.has(selector)) return;
			issues.push({ selector, html: snippetOf(el) });
		});
		return {
			ok: true,
			applied: true,
			issues: issues.slice(0, 15),
			issueCount: issues.length,
			checked: reading.checked,
			total: reading.total,
			truncated: reading.total > reading.checked,
			unreadComponents: countUnreadComponents(),
		};
	}

	// ---- Page view ----
	// The whole page as people with other vision see it, so the auditor can
	// see what still stands apart by contrast, shape or text alone. One view
	// at a time; choosing another replaces it, and nothing is measured. The
	// colour-vision filter is an SVG element the Scanner owns, hidden and
	// out of the accessibility tree, referenced from the root's filter.
	function currentPageView() {
		const style = document.getElementById(PAGE_VIEW_STYLE_ID);
		return style ? style.getAttribute('data-view') : null;
	}

	/* A measure that reads colours sets the view aside by disabling its style
	   element. The element is the view's identity: a view chosen or removed
	   meanwhile is a different element or none, so ending the measure never
	   overwrites that choice. Overlapping measures count, and the view comes
	   back when the last one ends. The chosen view keeps being reported while
	   it is set aside. */
	const pageViewHolds = new WeakMap();
	let pageViewHoldSerial = 0;

	function pageViewSuspended() {
		const style = document.getElementById(PAGE_VIEW_STYLE_ID);
		const hold = style && pageViewHolds.get(style);
		return !!hold && hold.count > 0;
	}

	function suspendPageView() {
		const style = document.getElementById(PAGE_VIEW_STYLE_ID);
		if (!style) return { ok: true, view: null, token: 0 };
		let hold = pageViewHolds.get(style);
		if (!hold) {
			pageViewHoldSerial += 1;
			hold = { token: pageViewHoldSerial, count: 0 };
			pageViewHolds.set(style, hold);
		}
		hold.count += 1;
		style.setAttribute('media', 'not all');
		return { ok: true, view: style.getAttribute('data-view'), token: hold.token };
	}

	function resumePageView(token) {
		const style = document.getElementById(PAGE_VIEW_STYLE_ID);
		const hold = style && pageViewHolds.get(style);
		if (!hold || hold.token !== token || hold.count < 1) return { ok: true, resumed: false };
		hold.count -= 1;
		if (!hold.count) style.removeAttribute('media');
		return { ok: true, resumed: !hold.count };
	}

	function removePageView() {
		const style = document.getElementById(PAGE_VIEW_STYLE_ID);
		if (style) style.remove();
		const svg = document.getElementById(PAGE_VIEW_SVG_ID);
		if (svg) svg.remove();
		syncDisplayFilter();
		return { ok: true, greyscale: false, view: null };
	}

	function applyPageView(mode) {
		if (!ScannerHelpers.PAGE_VIEW_MODES.includes(mode)) return { ok: false };
		removePageView();
		const matrix = ScannerHelpers.pageViewMatrix(mode);
		if (matrix) {
			const SVG_NS = 'http://www.w3.org/2000/svg';
			const svg = document.createElementNS(SVG_NS, 'svg');
			svg.id = PAGE_VIEW_SVG_ID;
			svg.setAttribute('aria-hidden', 'true');
			svg.setAttribute('focusable', 'false');
			svg.setAttribute('width', '0');
			svg.setAttribute('height', '0');
			svg.style.setProperty('position', 'absolute', 'important');
			svg.style.setProperty('pointer-events', 'none', 'important');
			const filter = document.createElementNS(SVG_NS, 'filter');
			filter.id = PAGE_VIEW_FILTER_ID;
			// The matrices are defined on linear light.
			filter.setAttribute('color-interpolation-filters', 'linearRGB');
			const transform = document.createElementNS(SVG_NS, 'feColorMatrix');
			transform.setAttribute('type', 'matrix');
			transform.setAttribute('values', matrix);
			filter.appendChild(transform);
			svg.appendChild(filter);
			document.documentElement.appendChild(svg);
		}
		const style = document.createElement('style');
		style.id = PAGE_VIEW_STYLE_ID;
		style.setAttribute('data-view', mode);
		document.documentElement.appendChild(style);
		syncDisplayFilter();
		return { ok: true, greyscale: mode === 'greyscale', view: mode };
	}

	// ---- Display changes ----
	// The worker puts the colour, font and weight rules on the page; the page
	// keeps the settings it applied, in memory, so the worker can take the same
	// rules off again and the panel can read what is on. A reload drops both.
	// Inverted colours are a filter on the root element, which the page view
	// also filters: one element takes one `filter`, so the two are composed
	// into the one rule that is on the page.
	// { settings, serial, holds } or null. `serial` names this application of
	// the settings, so a measure that set them aside puts them back only if
	// they are still the ones it took off; `holds` counts overlapping measures.
	let displayState = null;
	let displaySerial = 0;

	function displayInverted() {
		return !!displayState && displayState.holds === 0 && ScannerHelpers.displayInverts(displayState.settings);
	}

	function setDisplayFilter(style, mode, inverted) {
		const filter = ScannerHelpers.composedPageFilter(mode, inverted, PAGE_VIEW_FILTER_ID);
		style.textContent = `html { filter: ${filter} !important; }`;
		if (!inverted) return;
		// The implicit browser canvas sits outside the root's filter.
		const transparent = [document.documentElement, document.body].filter(Boolean).every(element => {
			const paint = getComputedStyle(element);
			return paint.backgroundColor === 'rgba(0, 0, 0, 0)' && paint.backgroundImage === 'none';
		});
		if (transparent) style.textContent += '\nhtml { background-color: Canvas !important; }';
	}

	function syncDisplayFilter() {
		const viewStyle = document.getElementById(PAGE_VIEW_STYLE_ID);
		let style = document.getElementById(DISPLAY_STYLE_ID);
		const inverted = displayInverted();
		if (viewStyle) {
			// The view's own style element carries both, so a measure that sets
			// the view aside still finds the same element to resume.
			if (style) style.remove();
			setDisplayFilter(viewStyle, viewStyle.getAttribute('data-view'), inverted);
			return;
		}
		if (!inverted) {
			if (style) style.remove();
			return;
		}
		if (!style) {
			style = document.createElement('style');
			style.id = DISPLAY_STYLE_ID;
			document.documentElement.appendChild(style);
		}
		setDisplayFilter(style, '', true);
	}

	// The settings the page holds, or null: the page's own settings are held as nothing.
	function currentDisplay() {
		return displayState ? displayState.settings : null;
	}

	function displaySuspended() {
		return !!displayState && displayState.holds > 0;
	}

	function recordDisplay(settings, style) {
		displaySerial += 1;
		displayState = ScannerHelpers.displayIsPageOwn(settings)
			? null
			: { settings: ScannerHelpers.normaliseDisplaySettings(settings), style, serial: displaySerial, holds: 0 };
		syncDisplayFilter();
		return { ok: true, display: currentDisplay() };
	}

	// `first` is true for the suspension that takes the rules off; an overlapping one finds them off already.
	function suspendDisplay() {
		if (!displayState) return { ok: true, settings: null, serial: 0, first: false };
		displayState.holds += 1;
		syncDisplayFilter();
		return { ok: true, settings: displayState.settings, style: displayState.style, serial: displayState.serial, first: displayState.holds === 1 };
	}

	function resumeDisplay(serial) {
		if (!displayState || displayState.serial !== serial || displayState.holds < 1) return { ok: true, resumed: false, settings: null };
		displayState.holds -= 1;
		syncDisplayFilter();
		const resumed = displayState.holds === 0;
		return { ok: true, resumed, settings: resumed ? displayState.settings : null, style: resumed ? displayState.style : null };
	}

	function removeTextSpacing() {
		const style = document.getElementById(SPACING_STYLE_ID);
		if (style) style.remove();
		spacingShadowStyles.forEach(sheet => sheet.remove());
		spacingShadowStyles = [];
		return { ok: true, applied: false };
	}

	function spacingStatus() {
		return { ok: true, applied: !!document.getElementById(SPACING_STYLE_ID) };
	}

	// ---- Expected-announcement collection ----
	// Read-only control census for the AT stage: role, computed accessible
	// name, visible label and states for every visible interactive control,
	// so the panel can show what a screen reader SHOULD announce and which
	// Dragon commands ought to work. No overlays, no focus changes — but it
	// still needs injection, so it runs BEFORE AT-safe mode goes on (the
	// worker's choke point enforces that ordering).

	const ANNOUNCE_CONTROL_CAP = 150;

	// The control's role as assistive technology resolves it: explicit
	// role attribute first, else the native element's implicit widget role.
	// Non-control tabindex stops return '' and are skipped — the preview is
	// about controls, not every focusable node.
	function announceControlRole(el) {
		const explicit = (el.getAttribute('role') || '').trim().toLowerCase();
		if (explicit) return explicit;
		const tag = el.tagName.toLowerCase();
		if (tag === 'a' && el.hasAttribute('href')) return 'link';
		if (tag === 'button') return 'button';
		if (tag === 'select') return (el.multiple || el.size > 1) ? 'listbox' : 'combobox';
		if (tag === 'textarea') return 'textarea';
		if (tag === 'input') {
			const type = (el.getAttribute('type') || 'text').toLowerCase();
			if (type === 'hidden') return '';
			if (type === 'checkbox') return 'checkbox';
			if (type === 'radio') return 'radio';
			if (type === 'range') return 'slider';
			if (type === 'number') return 'spinbutton';
			if (type === 'search') return 'searchbox';
			if (type === 'button' || type === 'submit' || type === 'reset' || type === 'image') return 'button';
			return 'edit';
		}
		return '';
	}

	// Spoken state words, in the order a screen reader tends to append them.
	function announceControlStates(el) {
		const states = [];
		try {
			if (el.matches('input[type="checkbox"], input[type="radio"]')) {
				states.push(el.checked ? 'checked' : 'not checked');
			} else {
				const checked = el.getAttribute('aria-checked');
				if (checked === 'true') states.push('checked');
				else if (checked === 'false') states.push('not checked');
				else if (checked === 'mixed') states.push('partially checked');
			}
			const pressed = el.getAttribute('aria-pressed');
			if (pressed === 'true') states.push('pressed');
			else if (pressed === 'false') states.push('not pressed');
			const expanded = el.getAttribute('aria-expanded');
			if (expanded === 'true') states.push('expanded');
			else if (expanded === 'false') states.push('collapsed');
			if (el.required || el.getAttribute('aria-required') === 'true') states.push('required');
			if (el.disabled || el.getAttribute('aria-disabled') === 'true') states.push('unavailable');
		} catch (err) { /* states are best effort */ }
		return states;
	}

	// The text a sighted user actually sees on the control — the SC 2.5.3
	// comparison side. Form fields use their <label>; anything else uses its
	// rendered text. Icon-only controls return '' (nothing visible to say).
	function announceVisibleText(el) {
		if (el.matches('input, select, textarea')) {
			if (el.labels && el.labels.length && el.labels[0].textContent.trim()) {
				return el.labels[0].textContent.replace(/\s+/g, ' ').trim().slice(0, 80);
			}
			const type = (el.getAttribute('type') || '').toLowerCase();
			if ((type === 'submit' || type === 'button' || type === 'reset') && el.value) {
				return String(el.value).replace(/\s+/g, ' ').trim().slice(0, 80);
			}
			return '';
		}
		// Rendered text only: text the page hides is not a visible label, and
		// the computed name leaves it out. An engine without layout has no
		// innerText, so the node's text stands in there.
		const rendered = typeof el.innerText === 'string' ? el.innerText : (el.textContent || '');
		return rendered.replace(/\s+/g, ' ').trim().slice(0, 80);
	}

	function collectAnnouncements() {
		const controls = [];
		let total = 0;
		document.querySelectorAll('a[href], button, input, select, textarea, [role]').forEach(el => {
			if (ownNode(el) || !isVisible(el)) return;
			const role = announceControlRole(el);
			if (!role) return;
			total += 1;
			if (controls.length >= ANNOUNCE_CONTROL_CAP) return;
			controls.push({
				selector: cssPath(el),
				tag: el.tagName.toLowerCase(),
				role,
				name: accessibleName(el),
				visibleText: announceVisibleText(el),
				states: announceControlStates(el),
				html: snippetOf(el, 120),
			});
		});
		return { ok: true, controls, total, truncated: total > controls.length };
	}

	// ---- Page inventories ----
	// Read-only lists of the visible links, images and form fields, in
	// document order, for the checks that ask about each of them. Top frame
	// only, capped with the true total reported; ScannerHelpers.groupInventory
	// sorts the rows into what needs a look.

	const INVENTORY_SELECTORS = {
		links: 'a[href], area[href], [role="link"]',
		images: 'img, [role="img"], input[type="image"], svg',
		fields: 'input, select, textarea, [role="textbox"], [role="searchbox"], [role="combobox"], [role="listbox"], '
			+ '[role="checkbox"], [role="radio"], [role="switch"], [role="slider"], [role="spinbutton"]',
	};
	const INVENTORY_NON_FIELD_INPUTS = new Set(['hidden', 'submit', 'reset', 'button', 'image']);
	const INVENTORY_TEXT_MAX = 200;

	// An image map's areas have no layout of their own; they are shown where
	// the image that uses their map is.
	function inventoryVisible(el) {
		if (ownNode(el)) return false;
		if (el.tagName.toLowerCase() !== 'area') return isVisible(el);
		const map = el.closest('map');
		if (!map || !map.name) return false;
		const image = document.querySelector(`img[usemap="#${(window.CSS && CSS.escape) ? CSS.escape(map.name) : map.name}"]`);
		return !!image && isVisible(image);
	}

	/* Where a link goes, as an auditor reads it: path and query for the
	   page's own address, host and path for another, and the address as
	   written for anything that is not a web address. The fragment stays,
	   so two links to different places on one page read differently. */
	function inventoryDestination(el) {
		const raw = (el.getAttribute('href') || el.getAttribute('xlink:href') || '').trim();
		if (!raw) return '';
		let url;
		try { url = new URL(raw, document.baseURI); } catch (err) { return raw.slice(0, INVENTORY_TEXT_MAX); }
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return raw.slice(0, INVENTORY_TEXT_MAX);
		const local = url.origin === location.origin ? '' : url.host;
		return `${local}${url.pathname}${url.search}${url.hash}`.slice(0, INVENTORY_TEXT_MAX);
	}

	function inventoryFileName(el) {
		const source = el.currentSrc || el.getAttribute('src') || '';
		if (!source || /^data:/i.test(source)) return '';
		let path = source;
		try { path = new URL(source, document.baseURI).pathname; } catch (err) { /* keep the written source */ }
		const last = path.split('/').filter(Boolean).pop() || '';
		try { return decodeURIComponent(last).slice(0, INVENTORY_TEXT_MAX); } catch (err) { return last.slice(0, INVENTORY_TEXT_MAX); }
	}

	function inventoryDecorative(el) {
		if (el.getAttribute('alt') === '') return true;
		const role = (el.getAttribute('role') || '').trim().toLowerCase();
		if (role === 'presentation' || role === 'none') return true;
		return !!el.closest('[aria-hidden="true"]');
	}

	// A field named only by its placeholder: nothing else the name could come from.
	function inventoryPlaceholderOnly(el) {
		if (!(el.getAttribute('placeholder') || '').trim()) return false;
		if (el.labels && el.labels.length) return false;
		return !['aria-label', 'aria-labelledby', 'title'].some(attribute => (el.getAttribute(attribute) || '').trim());
	}

	function inventoryFieldStates(el) {
		const states = [];
		if (el.required || el.getAttribute('aria-required') === 'true') states.push('required');
		if (el.disabled || el.getAttribute('aria-disabled') === 'true') states.push('disabled');
		if (el.readOnly || el.getAttribute('aria-readonly') === 'true') states.push('read only');
		const invalid = el.getAttribute('aria-invalid');
		if (invalid && invalid !== 'false') states.push('invalid');
		return states;
	}

	function inventoryRow(kind, el) {
		const row = { selector: deepPath(el), name: accessibleName(el) };
		if (kind === 'links') {
			row.destination = inventoryDestination(el);
			row.newWindow = (el.getAttribute('target') || '').toLowerCase() === '_blank';
		} else if (kind === 'images') {
			row.source = inventoryFileName(el);
			row.decorative = inventoryDecorative(el);
		} else {
			row.kind = ScannerHelpers.controlRoleLabel({
				role: announceControlRole(el),
				tag: el.tagName.toLowerCase(),
				type: el.getAttribute('type') || '',
			});
			row.states = inventoryFieldStates(el);
			row.placeholderOnly = inventoryPlaceholderOnly(el);
		}
		return row;
	}

	function inventoryCounts(kind, el) {
		const tag = el.tagName.toLowerCase();
		if (kind === 'images' && tag === 'svg') {
			// A drawing inside another counted image is part of that image.
			const parent = el.parentElement;
			if (parent && parent.closest('svg, [role="img"]')) return false;
		}
		if (kind === 'fields' && tag === 'input') {
			return !INVENTORY_NON_FIELD_INPUTS.has((el.getAttribute('type') || 'text').toLowerCase());
		}
		return true;
	}

	/* The link reading takes a document and queries it with
	   querySelectorAll. Handing it this stand-in makes those queries look
	   inside open shadow roots too. */
	function collectLinkReadingDeep() {
		const deepDocument = new Proxy(document, {
			get(target, key) {
				if (key === 'querySelectorAll') return selector => queryAllWithOpenShadow(document, selector);
				const value = target[key];
				return typeof value === 'function' ? value.bind(target) : value;
			},
		});
		const reading = ScannerLinkCues.collectLinkReading(deepDocument, window, accessibleName,
			link => (link.getRootNode().host ? deepPath(link) : ScannerDomIdentity.cssPathFor(link)));
		reading.unreadComponents = countUnreadComponents();
		return reading;
	}

	function collectInventory(kind) {
		const selector = INVENTORY_SELECTORS[kind];
		if (!selector) return { ok: false, error: 'This list is not one the page can collect.' };
		const rows = [];
		let total = 0;
		queryAllWithOpenShadow(document, selector).forEach(el => {
			if (!inventoryCounts(kind, el) || !inventoryVisible(el)) return;
			total += 1;
			if (rows.length < ScannerHelpers.INVENTORY_ROW_CAP) rows.push(inventoryRow(kind, el));
		});
		return { ok: true, kind, rows, total, truncated: total > rows.length, url: location.href, unreadComponents: countUnreadComponents() };
	}

	/* ---- Skipping repeated content ----
	   What the page offers for getting past repeated blocks: the first Tab
	   stop and, where it links to a place on the same page, whether that
	   place exists; the main landmark; and the first heading of the main
	   content. Read only: nothing is clicked, focused or followed. The first
	   stop is the first element sequential focus reaches in tabindex order,
	   whether or not it is on screen, since a skip link usually sits off
	   screen until it has focus. */
	function firstSequentialStop() {
		const positive = [];
		const natural = [];
		document.querySelectorAll(TABBABLE_SELECTOR).forEach(el => {
			if (ownNode(el) || el.disabled || el.closest('[inert]')) return;
			const tabindex = el.getAttribute('tabindex');
			if (tabindex !== null && !(Number(tabindex) >= 0)) return;
			if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true })) return;
			if (tabindex !== null && Number(tabindex) > 0) positive.push(el);
			else natural.push(el);
		});
		positive.sort((a, b) => Number(a.getAttribute('tabindex')) - Number(b.getAttribute('tabindex')));
		return positive[0] || natural[0] || null;
	}

	function inPageTarget(el) {
		if (!el || el.tagName !== 'A' || !el.hasAttribute('href')) return null;
		let url;
		try { url = new URL(el.getAttribute('href'), location.href); } catch (err) { return null; }
		const here = new URL(location.href);
		if (url.hash.length < 2 || url.origin !== here.origin || url.pathname !== here.pathname || url.search !== here.search) return null;
		let id = url.hash.slice(1);
		try { id = decodeURIComponent(id); } catch (err) { /* the raw fragment is the id */ }
		return { hash: url.hash, element: document.getElementById(id) || document.getElementsByName(id)[0] || null };
	}

	function headingFacts(el) {
		if (!el) return null;
		const tag = el.tagName.toUpperCase();
		const level = /^H[1-6]$/.test(tag) ? Number(tag.slice(1)) : (Number(el.getAttribute('aria-level')) || 2);
		return { level, text: normalText(el.textContent, 80) };
	}

	function collectBypass() {
		const shown = el => !ownNode(el) && (typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true }));
		const mains = Array.from(document.querySelectorAll('main, [role="main"]')).filter(shown);
		const first = firstSequentialStop();
		const target = inPageTarget(first);
		const headingSelector = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
		const heading = mains.length
			? Array.from(mains[0].querySelectorAll(headingSelector)).find(shown)
			: Array.from(document.querySelectorAll('h1, [role="heading"][aria-level="1"]')).find(shown);
		return {
			ok: true,
			url: location.href,
			firstStop: first ? {
				name: normalText(accessibleName(first), 80),
				selector: cssPath(first),
				inPage: !!target,
				target: target ? normalText(target.hash, 60) : '',
				targetFound: !!(target && target.element),
			} : null,
			mainCount: mains.length,
			heading: heading ? Object.assign(headingFacts(heading), { inMain: mains.length > 0 }) : null,
		};
	}

	// ---- Page inspectors ----
	// Evidence for the checks a scan cannot judge. The collect commands only
	// read the page; the two probes act on it (hovering, focusing and
	// pressing keys), so the panel runs them only on an explicit button. The
	// last probe's results stay here until the page unloads, so a later
	// read-only collect still carries them.

	function settle(ms) {
		return new Promise(resolve => {
			requestAnimationFrame(() => setTimeout(resolve, ms || 120));
		});
	}

	function normalText(value, max) {
		return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max || 120);
	}

	function idRefs(el, attribute) {
		return String(el.getAttribute(attribute) || '').split(/\s+/).filter(Boolean)
			.map(id => elementById(el, id)).filter(Boolean);
	}

	function hiddenFromAll(el) {
		return !!(el.closest && el.closest('[aria-hidden="true"], [hidden]'));
	}

	// Shown to a sighted user: laid out, not visibility-hidden, not faded out.
	function isShown(el) {
		if (!el || !el.isConnected || !isVisible(el)) return false;
		const style = window.getComputedStyle(el);
		return style.visibility !== 'hidden' && Number(style.opacity) > 0.05;
	}

	const FOCUSABLE_SELECTOR = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]';

	function isFocusable(el) {
		return !!(el.matches && el.matches(FOCUSABLE_SELECTOR) && el.tabIndex >= 0 && !el.disabled);
	}

	function isEditable(el) {
		return !!(el && (el.isContentEditable || (el.matches && el.matches('input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]), textarea, select'))));
	}

	// -- Reading order --

	const READING_BLOCK_SELECTOR = 'h1, h2, h3, h4, h5, h6, p, li, dt, dd, blockquote, figcaption, caption, th, td, label, legend, '
		+ 'a[href], button, input:not([type="hidden"]), select, textarea, img[alt]:not([alt=""]), [role="button"], [role="link"], [role="heading"]';
	const READING_BLOCK_CAP = 300;
	const REORDER_ANCESTOR_HOPS = 3;

	// Moved on screen by CSS: a flex or grid item with its own order, or one
	// whose flex container runs in reverse — here or a few levels up.
	function cssReordered(el) {
		let node = el;
		for (let hop = 0; node && node.parentElement && hop <= REORDER_ANCESTOR_HOPS; hop += 1) {
			const parentStyle = window.getComputedStyle(node.parentElement);
			if (/flex|grid/.test(parentStyle.display)) {
				if (window.getComputedStyle(node).order !== '0') return true;
				if (/reverse/.test(parentStyle.flexDirection || '') && /flex/.test(parentStyle.display)) return true;
			}
			node = node.parentElement;
		}
		return false;
	}

	// `elementsOut`, where given, receives each block's element in block order.
	function collectReadingOrder(elementsOut) {
		const blocks = [];
		let total = 0;
		document.querySelectorAll(READING_BLOCK_SELECTOR).forEach(el => {
			if (ownNode(el) || hiddenFromAll(el) || !isShown(el)) return;
			total += 1;
			if (blocks.length >= READING_BLOCK_CAP) return;
			if (elementsOut) elementsOut.push(el);
			blocks.push({
				order: blocks.length + 1,
				selector: cssPath(el),
				html: snippetOf(el, 160),
				tag: el.tagName.toLowerCase(),
				text: normalText(el.tagName === 'IMG' ? el.getAttribute('alt') : heuristicLabelText(el), 80),
				rect: pageRect(el),
				reordered: cssReordered(el),
			});
		});
		const dir = (document.documentElement.getAttribute('dir') || (document.body && window.getComputedStyle(document.body).direction) || '').toLowerCase();
		return { blocks, total, rtl: dir === 'rtl' };
	}

	// Numbers every block on the page in the order it is read, the flagged
	// ones marked with ! in the same way as flagged tab stops.
	function drawReadingOrderOverlay() {
		clearOverlay();
		const root = overlayRoot();
		const blockElements = [];
		const evidence = collectReadingOrder(blockElements);
		const analysis = ScannerHelpers.analyseReadingOrder(evidence);
		evidence.blocks.forEach((block, index) => {
			const flagged = analysis.items[index] && analysis.items[index].flags.length > 0;
			const badge = chip(`${block.order}${flagged ? '!' : ''}`, block.rect.x - 4, block.rect.y - 4);
			if (flagged) {
				badge.setAttribute('data-a11y-reading-flagged', '');
				badge.style.setProperty('border', `3px dashed ${ScannerPalette.highlightGlow}`, 'important');
				badge.style.setProperty('outline', `2px solid ${annotationLook.hex}`, 'important');
			}
			badge.setAttribute('data-a11y-reading-order', String(block.order));
			root.appendChild(badge);
			const el = blockElements[index];
			if (el) anchorOverlay(el, [badge], live => { if (live) moveTo(badge, live.x - 4, live.y - 4); });
		});
		return { ok: true, blockCount: evidence.blocks.length, flaggedCount: analysis.flaggedCount };
	}

	// -- Tables --

	const TABLE_CAP = 30;
	const TABLE_CELL_CHECK_CAP = 60;
	const TABLE_SPAN_CAP = 50;

	// The table as a grid of cells, merged cells filling every slot they span.
	function tableGrid(table) {
		const grid = [];
		const rows = Array.from(table.rows);
		rows.forEach((row, r) => {
			grid[r] = grid[r] || [];
			let c = 0;
			Array.from(row.cells).forEach(cell => {
				while (grid[r][c]) c += 1;
				const colspan = Math.max(1, Math.min(TABLE_SPAN_CAP, cell.colSpan || 1));
				const rowspan = Math.max(1, Math.min(TABLE_SPAN_CAP, cell.rowSpan || 1));
				for (let dr = 0; dr < rowspan && r + dr < rows.length; dr += 1) {
					grid[r + dr] = grid[r + dr] || [];
					for (let dc = 0; dc < colspan; dc += 1) grid[r + dr][c + dc] = cell;
				}
				c += colspan;
			});
		});
		return grid;
	}

	function cellText(cell) {
		return normalText(cell.getAttribute('aria-label') || cell.textContent, 60);
	}

	/* The headers a data cell is announced with: its headers attribute where
	   it has one, otherwise the header cells above it in its column and
	   before it in its row, by scope or, without one, by position. */
	function cellHeaders(table, grid, cell, r, c, broken) {
		if (cell.hasAttribute('headers')) {
			return String(cell.getAttribute('headers')).split(/\s+/).filter(Boolean).map(id => {
				const ref = elementById(cell, id);
				if (!ref || !table.contains(ref)) { broken.add(id); return ''; }
				return cellText(ref);
			}).filter(Boolean);
		}
		const rowAllHeaders = rr => (grid[rr] || []).every(slot => slot && slot.tagName === 'TH');
		const found = [];
		for (let rr = 0; rr < r; rr += 1) {
			const slot = grid[rr] && grid[rr][c];
			if (!slot || slot.tagName !== 'TH' || found.includes(slot)) continue;
			const scope = (slot.getAttribute('scope') || '').toLowerCase();
			if (scope === 'col' || scope === 'colgroup' || (!scope && (rowAllHeaders(rr) || (slot.parentElement && slot.parentElement.parentElement && slot.parentElement.parentElement.tagName === 'THEAD')))) found.push(slot);
		}
		for (let cc = 0; cc < c; cc += 1) {
			const slot = grid[r] && grid[r][cc];
			if (!slot || slot.tagName !== 'TH' || found.includes(slot)) continue;
			const scope = (slot.getAttribute('scope') || '').toLowerCase();
			if (scope === 'row' || scope === 'rowgroup' || (!scope && !rowAllHeaders(r))) found.push(slot);
		}
		return found.map(cellText).filter(Boolean);
	}

	function tableName(table) {
		const label = normalText(table.getAttribute('aria-label'));
		if (label) return label;
		const labelled = accessibleLabelledBy(table);
		if (labelled) return labelled;
		const caption = table.caption || table.querySelector(':scope > [role="caption"]');
		return caption ? normalText(caption.textContent, 80) : '';
	}

	function nativeTableRecord(table) {
		const own = selector => Array.from(table.querySelectorAll(selector)).filter(el => el.closest('table') === table);
		const ths = own('th');
		const grid = tableGrid(table);
		const presentational = /^(presentation|none)$/i.test(table.getAttribute('role') || '');
		const broken = new Set();
		const checked = new Set();
		const sample = [];
		let cellsWithoutHeaders = 0;
		grid.forEach((row, r) => (row || []).forEach((cell, c) => {
			if (!cell || cell.tagName !== 'TD' || checked.has(cell) || checked.size >= TABLE_CELL_CHECK_CAP) return;
			checked.add(cell);
			const headers = cellHeaders(table, grid, cell, r, c, broken);
			if (!headers.length) cellsWithoutHeaders += 1;
			if (sample.length < 4 && cellText(cell)) sample.push({ cell: cellText(cell), headers });
		}));
		own('td[headers], th[headers]').forEach(cell => {
			String(cell.getAttribute('headers')).split(/\s+/).filter(Boolean).forEach(id => {
				const ref = elementById(cell, id);
				if (!ref || !table.contains(ref)) broken.add(id);
			});
		});
		return {
			selector: cssPath(table),
			html: snippetOf(table, 200),
			name: tableName(table),
			presentational,
			hasCaption: !!(table.caption && normalText(table.caption.textContent)),
			rows: grid.length,
			cols: grid.reduce((max, row) => Math.max(max, (row || []).length), 0),
			thCount: ths.length,
			emptyHeaderCount: ths.filter(th => !normalText(th.textContent) && !normalText(th.getAttribute('aria-label'))).length,
			brokenHeadersRefs: broken.size,
			cellsChecked: checked.size,
			cellsWithoutHeaders,
			sample,
		};
	}

	function ariaTableRecord(table) {
		const rows = Array.from(table.querySelectorAll('[role="row"]'));
		const headers = table.querySelectorAll('[role="columnheader"], [role="rowheader"]');
		return {
			selector: cssPath(table),
			html: snippetOf(table, 200),
			name: tableName(table),
			presentational: false,
			hasCaption: false,
			rows: rows.length,
			cols: rows.reduce((max, row) => Math.max(max, row.querySelectorAll('[role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]').length), 0),
			thCount: headers.length,
			emptyHeaderCount: Array.from(headers).filter(h => !normalText(h.textContent) && !normalText(h.getAttribute('aria-label'))).length,
			brokenHeadersRefs: 0,
			cellsChecked: 0,
			cellsWithoutHeaders: 0,
			sample: [],
		};
	}

	function collectTables() {
		const tables = [];
		let total = 0;
		document.querySelectorAll('table, [role="table"], [role="grid"], [role="treegrid"]').forEach(table => {
			if (ownNode(table) || hiddenFromAll(table) || !isVisible(table)) return;
			total += 1;
			if (tables.length >= TABLE_CAP) return;
			tables.push(table.tagName === 'TABLE' ? nativeTableRecord(table) : ariaTableRecord(table));
		});
		return { ok: true, tables, total };
	}

	// -- Audio and video --

	const PLAYER_HOSTS = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com|dailymotion\.com|wistia\.(com|net)|brightcove\.(com|net)|jwplayer\.com|jwplatform\.com|kaltura\.com|soundcloud\.com|spotify\.com|loom\.com|vidyard\.com|twitch\.tv)$/i;
	const MEDIA_CAP = 30;
	const TRANSCRIPT_TEXT = /\btranscript\b/i;
	const TRANSCRIPT_ANCESTOR_HOPS = 3;

	function playerUrl(frame) {
		try {
			const url = new URL(frame.src, document.baseURI);
			return PLAYER_HOSTS.test(url.hostname) ? url : null;
		} catch (err) {
			return null;
		}
	}

	// A transcript named in the media's own description or within a few
	// levels of it: a link, a button, a disclosure or a heading.
	function transcriptNearby(el) {
		if (idRefs(el, 'aria-describedby').some(ref => TRANSCRIPT_TEXT.test(ref.textContent || ''))) return true;
		let node = el.parentElement;
		for (let hop = 0; node && hop < TRANSCRIPT_ANCESTOR_HOPS; hop += 1) {
			if (node === document.body || node.matches('main, [role="main"]')) break;
			const named = Array.from(node.querySelectorAll('a, button, summary, h2, h3, h4, h5, h6, [id*="transcript" i], [class*="transcript" i]'))
				.some(child => TRANSCRIPT_TEXT.test(child.textContent || '') || /transcript/i.test(`${child.id} ${child.className}`));
			if (named) return true;
			node = node.parentElement;
		}
		return false;
	}

	function mediaName(el) {
		const figure = el.closest && el.closest('figure');
		const caption = figure && figure.querySelector('figcaption');
		return normalText(el.getAttribute('aria-label') || el.getAttribute('title') || (caption && caption.textContent) || '', 80);
	}

	function collectMedia() {
		const items = [];
		document.querySelectorAll('video, audio').forEach(el => {
			if (ownNode(el) || items.length >= MEDIA_CAP) return;
			const tracks = Array.from(el.querySelectorAll('track'));
			items.push({
				selector: cssPath(el),
				html: snippetOf(el, 200),
				kind: el.tagName.toLowerCase(),
				name: mediaName(el),
				autoplay: !!el.autoplay,
				muted: !!el.muted,
				playing: !el.paused && !el.ended && el.currentTime > 0,
				controls: !!el.controls,
				captionTracks: tracks.filter(track => /^(captions|subtitles)$/i.test(track.kind || track.getAttribute('kind') || 'subtitles')).length,
				descriptionTracks: tracks.filter(track => /^descriptions$/i.test(track.kind || track.getAttribute('kind') || '')).length,
				transcriptNearby: transcriptNearby(el),
			});
		});
		document.querySelectorAll('iframe[src]').forEach(frame => {
			if (ownNode(frame) || items.length >= MEDIA_CAP) return;
			const url = playerUrl(frame);
			if (!url) return;
			const param = name => (url.searchParams.get(name) || '').toLowerCase();
			items.push({
				selector: cssPath(frame),
				html: snippetOf(frame, 200),
				kind: 'embed',
				name: normalText(frame.getAttribute('title') || frame.getAttribute('aria-label') || '', 80),
				autoplay: ['1', 'true'].includes(param('autoplay')),
				// The muted parameter is read where a player names one; without
				// it the sound is unknown, and unknown is never assumed muted.
				muted: ['1', 'true'].includes(param('mute')) || ['1', 'true'].includes(param('muted')) ? true : null,
				playing: false,
				controls: param('controls') !== '0',
				captionTracks: 0,
				descriptionTracks: 0,
				transcriptNearby: transcriptNearby(frame),
			});
		});
		return { ok: true, items };
	}

	// -- Status messages and live regions --

	const LIVE_SELECTOR = '[aria-live], [role="status"], [role="alert"], [role="log"], [role="marquee"], [role="timer"], output';
	const IMPLICIT_LIVE = { status: 'polite', alert: 'assertive', log: 'polite', marquee: 'off', timer: 'off' };
	const LIVE_REGION_CAP = 40;
	const LIVE_EVENT_CAP = 40;
	const STATUS_HINT = /(status|message|alert|toast|notif|snackbar|flash|feedback|result|count|error|success|saved)/i;
	const STATUS_TEXT = /\b(saved|added|removed|deleted|updated|sent|copied|loading|results?|found|success|successful|error|failed|no matches)\b/i;
	const STATUS_HINT_HOPS = 3;

	const liveWatch = { observer: null, active: false, events: null };

	function liveRole(el) {
		const role = (el.getAttribute('role') || '').toLowerCase();
		if (role && IMPLICIT_LIVE[role] !== undefined) return role;
		return el.tagName === 'OUTPUT' ? 'status' : '';
	}

	function liveValue(el) {
		const explicit = (el.getAttribute('aria-live') || '').toLowerCase();
		if (explicit) return explicit;
		return IMPLICIT_LIVE[liveRole(el)] || 'off';
	}

	function collectLiveRegions() {
		const regions = [];
		let total = 0;
		document.querySelectorAll(LIVE_SELECTOR).forEach(el => {
			if (ownNode(el)) return;
			total += 1;
			if (regions.length >= LIVE_REGION_CAP) return;
			regions.push({
				selector: cssPath(el),
				html: snippetOf(el, 160),
				role: liveRole(el),
				live: liveValue(el),
				hidden: hiddenFromAll(el) || !isVisible(el),
				text: normalText(el.textContent, 80),
			});
		});
		return { ok: true, regions, total, events: liveWatch.events, watching: liveWatch.active };
	}

	function looksLikeStatus(el, text) {
		if (STATUS_TEXT.test(text)) return true;
		let node = el;
		for (let hop = 0; node && hop <= STATUS_HINT_HOPS; hop += 1) {
			if (STATUS_HINT.test(`${node.id || ''} ${typeof node.className === 'string' ? node.className : ''}`)) return true;
			node = node.parentElement;
		}
		return false;
	}

	function recordLiveText(el) {
		if (!el || ownNode(el) || !liveWatch.events || liveWatch.events.length >= LIVE_EVENT_CAP) return;
		const text = normalText(el.textContent, 200);
		if (!text) return;
		const region = el.closest(LIVE_SELECTOR);
		if (!region && !isShown(el)) return;
		const selector = cssPath(el);
		if (liveWatch.events.some(event => event.selector === selector && event.text === text)) return;
		liveWatch.events.push({
			selector,
			html: snippetOf(el, 160),
			text,
			inRegion: !!region,
			regionSelector: region ? cssPath(region) : '',
			looksLikeStatus: looksLikeStatus(el, text),
		});
	}

	function onLiveMutations(mutations) {
		mutations.forEach(mutation => {
			if (mutation.type === 'characterData') {
				recordLiveText(mutation.target.parentElement);
				return;
			}
			mutation.addedNodes.forEach(node => {
				recordLiveText(node.nodeType === 1 ? node : node.parentElement);
			});
		});
	}

	function startLiveWatch() {
		if (liveWatch.observer) liveWatch.observer.disconnect();
		liveWatch.events = [];
		liveWatch.observer = new MutationObserver(onLiveMutations);
		liveWatch.observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
		liveWatch.active = true;
		return collectLiveRegions();
	}

	function stopLiveWatch() {
		if (liveWatch.observer) liveWatch.observer.disconnect();
		liveWatch.observer = null;
		liveWatch.active = false;
		if (!liveWatch.events) liveWatch.events = [];
		return collectLiveRegions();
	}

	// -- Content on hover or focus --

	const HOVER_CANDIDATE_CAP = 25;
	const HOVER_PROBE_CAP = 15;
	const POPUP_SELECTOR = '[role="tooltip"], [role="menu"], [role="dialog"], [role="listbox"], [class*="tooltip" i], [class*="popover" i], '
		+ '[class*="dropdown" i], [class*="popup" i], [class*="flyout" i], [class*="submenu" i]';
	const TITLE_SKIP = 'html, head, head *, iframe, link, style, script, svg title';

	const hoverState = { probes: null };

	function hoverKind(el) {
		if (idRefs(el, 'aria-describedby').some(ref => !isShown(ref))) return 'describedby';
		if (el.matches('[data-tooltip], [data-tip], [data-toggle="tooltip"], [data-bs-toggle="tooltip"], [data-original-title]')) return 'tooltip';
		if (el.matches('[aria-haspopup]:not([aria-haspopup="false"])')) return 'popup';
		if (normalText(el.getAttribute('title')) && !el.matches(TITLE_SKIP)) return 'title';
		return '';
	}

	function collectHoverCandidates() {
		const candidates = [];
		const seen = new Set();
		let total = 0;
		document.querySelectorAll('[aria-describedby], [data-tooltip], [data-tip], [data-toggle="tooltip"], [data-bs-toggle="tooltip"], [data-original-title], [aria-haspopup], [title]').forEach(el => {
			if (seen.has(el) || ownNode(el) || hiddenFromAll(el) || !isShown(el)) return;
			seen.add(el);
			const kind = hoverKind(el);
			if (!kind) return;
			total += 1;
			if (candidates.length >= HOVER_CANDIDATE_CAP) return;
			candidates.push({
				selector: cssPath(el),
				html: snippetOf(el, 160),
				tag: el.tagName.toLowerCase(),
				name: accessibleName(el),
				kind,
				focusable: isFocusable(el),
			});
		});
		return { ok: true, candidates, total, probes: hoverState.probes };
	}

	// What might appear for this trigger: what it points at, the page's
	// pop-up-shaped elements, and the lists and boxes beside it.
	function popupPool(trigger) {
		const pool = new Set();
		idRefs(trigger, 'aria-describedby').concat(idRefs(trigger, 'aria-controls')).forEach(el => pool.add(el));
		document.querySelectorAll(POPUP_SELECTOR).forEach(el => pool.add(el));
		if (trigger.parentElement) {
			Array.from(trigger.parentElement.querySelectorAll('ul, ol, div, span')).slice(0, 30).forEach(el => pool.add(el));
		}
		pool.delete(trigger);
		return Array.from(pool).filter(el => !ownNode(el) && !el.contains(trigger));
	}

	function dispatchPointer(el, kinds) {
		const rect = el.getBoundingClientRect();
		const init = { bubbles: true, cancelable: true, composed: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, view: window };
		kinds.forEach(type => {
			const bubbles = !/enter|leave/.test(type);
			const options = Object.assign({}, init, { bubbles });
			const event = /^pointer/.test(type) && typeof PointerEvent === 'function'
				? new PointerEvent(type, Object.assign({ pointerType: 'mouse', isPrimary: true }, options))
				: new MouseEvent(type, options);
			el.dispatchEvent(event);
		});
	}

	function hoverOn(el) {
		dispatchPointer(el, ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']);
	}

	function hoverOff(el) {
		dispatchPointer(el, ['pointerout', 'pointerleave', 'mouseout', 'mouseleave']);
	}

	function pressEscape(fallback) {
		const target = (document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement)
			? document.activeElement
			: fallback;
		['keydown', 'keyup'].forEach(type => {
			target.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true }));
		});
	}

	/* Runs an action and returns what became visible because of it: from
	   the trigger's pool, and anything added to the page meanwhile. */
	async function revealedBy(trigger, action) {
		const pool = popupPool(trigger);
		const before = new Map(pool.map(el => [el, isShown(el)]));
		const added = [];
		const observer = new MutationObserver(list => list.forEach(mutation => mutation.addedNodes.forEach(node => {
			if (node.nodeType === 1 && !ownNode(node)) added.push(node);
		})));
		observer.observe(document.documentElement, { childList: true, subtree: true });
		action();
		await settle(150);
		observer.disconnect();
		const shown = pool.filter(el => !before.get(el) && isShown(el))
			.concat(added.filter(el => isShown(el) && !el.contains(trigger)));
		// The outermost of anything nested, so one tooltip counts once.
		return shown.filter(el => !shown.some(other => other !== el && other.contains(el)));
	}

	async function probeHoverContent() {
		const collected = collectHoverCandidates();
		const original = document.activeElement;
		const scroll = { x: window.scrollX, y: window.scrollY };
		const startHref = location.href;
		const probes = [];
		const targets = collected.candidates.filter(candidate => candidate.kind !== 'title').slice(0, HOVER_PROBE_CAP);
		try {
			for (const candidate of targets) {
				if (location.href !== startHref) break;
				const el = document.querySelector(candidate.selector);
				if (!el) continue;
				const probe = { selector: candidate.selector, appearedOnHover: false, appearedOnFocus: null, dismissedByEscape: null, staysOnPointerMove: null, contentText: '' };
				const onHover = await revealedBy(el, () => hoverOn(el));
				probe.appearedOnHover = onHover.length > 0;
				if (onHover.length) {
					probe.contentText = normalText(onHover[0].textContent, 120);
					hoverOff(el);
					hoverOn(onHover[0]);
					await settle(300);
					probe.staysOnPointerMove = onHover.some(isShown);
					hoverOff(onHover[0]);
					hoverOn(el);
					await settle(150);
					if (onHover.some(isShown)) {
						pressEscape(el);
						await settle(150);
						probe.dismissedByEscape = !onHover.some(isShown);
					}
				}
				hoverOff(el);
				await settle(150);
				if (location.href !== startHref) break;
				if (candidate.focusable) {
					const onFocus = await revealedBy(el, () => { try { el.focus({ preventScroll: true }); } catch (err) { /* not focusable after all */ } });
					probe.appearedOnFocus = onFocus.length > 0;
					if (onFocus.length) {
						if (!probe.contentText) probe.contentText = normalText(onFocus[0].textContent, 120);
						pressEscape(el);
						await settle(150);
						const closed = !onFocus.some(isShown);
						probe.dismissedByEscape = probe.dismissedByEscape === false ? false : closed;
					}
					try { el.blur(); } catch (err) { /* nothing to blur */ }
					await settle(100);
				}
				probes.push(probe);
				if (location.href !== startHref) break;
			}
		} finally {
			if (original && original !== document.body && typeof original.focus === 'function') {
				try { original.focus({ preventScroll: true }); } catch (err) { /* it may have gone */ }
			}
			window.scrollTo(scroll.x, scroll.y);
		}
		hoverState.probes = probes;
		return collectHoverCandidates();
	}

	// -- Character-key shortcuts and access keys --

	const PROBE_KEYS = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('').concat(['?', '/', '.', ',', '-', '=', '[', ']', ';', '\'', '`', '\\']);
	const KEY_CODES = { '?': 'Slash', '/': 'Slash', '.': 'Period', ',': 'Comma', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', ';': 'Semicolon', '\'': 'Quote', '`': 'Backquote', '\\': 'Backslash' };

	const keyState = { keys: null, probed: false, pageChangesByItself: false };

	function keyCodeFor(key) {
		if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`;
		if (/^[0-9]$/.test(key)) return `Digit${key}`;
		return KEY_CODES[key] || '';
	}

	function collectAccessKeys() {
		const accesskeys = [];
		document.querySelectorAll('[accesskey]').forEach(el => {
			if (ownNode(el) || accesskeys.length >= 40) return;
			const key = normalText(el.getAttribute('accesskey'), 8);
			if (!key) return;
			accesskeys.push({ selector: cssPath(el), html: snippetOf(el, 160), key, name: accessibleName(el) });
		});
		return { ok: true, accesskeys, keys: keyState.keys, probed: keyState.probed, pageChangesByItself: keyState.pageChangesByItself };
	}

	async function countMutations(action, ms) {
		let count = 0;
		const observer = new MutationObserver(list => list.forEach(mutation => {
			const el = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
			if (!ownNode(el)) count += 1;
		}));
		observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
		const result = action();
		await settle(ms);
		observer.disconnect();
		return { count, result };
	}

	/* Presses each key with focus on the page itself, never in a field. A
	   page that changes by itself (a carousel, a clock) would make every key
	   look as if it acted, so the content-change signal is dropped there and
	   the other four still count. */
	async function probeCharKeys() {
		const original = document.activeElement;
		const scroll = { x: window.scrollX, y: window.scrollY };
		const startHref = location.href;
		const keys = [];
		try {
			if (original && original !== document.body && typeof original.blur === 'function') original.blur();
			const idle = await countMutations(() => null, 150);
			keyState.pageChangesByItself = idle.count > 0;
			for (const key of PROBE_KEYS) {
				if (location.href !== startHref) break;
				if (isEditable(document.activeElement)) document.activeElement.blur();
				const target = (document.activeElement && document.activeElement !== document.documentElement) ? document.activeElement : document.body;
				const focusBefore = document.activeElement;
				const href = location.href;
				const scrolled = { x: window.scrollX, y: window.scrollY };
				const run = await countMutations(() => {
					let prevented = false;
					['keydown', 'keypress', 'keyup'].forEach(type => {
						const event = new KeyboardEvent(type, { key, code: keyCodeFor(key), shiftKey: key === '?', bubbles: true, cancelable: true, composed: true });
						target.dispatchEvent(event);
						if (event.defaultPrevented) prevented = true;
					});
					return prevented;
				}, 100);
				const effects = [];
				if (run.result) effects.push('prevented');
				if (run.count && !keyState.pageChangesByItself) effects.push('changed');
				if (document.activeElement !== focusBefore) effects.push('focus');
				if (window.scrollX !== scrolled.x || window.scrollY !== scrolled.y) effects.push('scrolled');
				if (location.href !== href) effects.push('address');
				keys.push({ key, effects });
				if (effects.length) {
					// Whatever the key opened is closed again before the next one,
					// and focus leaves any field it landed in.
					if (document.activeElement && document.activeElement !== document.body) {
						try { document.activeElement.blur(); } catch (err) { /* nothing to blur */ }
					}
					pressEscape(document.body);
					await settle(100);
				}
				if (location.href !== startHref) break;
			}
		} finally {
			if (original && original !== document.body && typeof original.focus === 'function') {
				try { original.focus({ preventScroll: true }); } catch (err) { /* it may have gone */ }
			}
			window.scrollTo(scroll.x, scroll.y);
		}
		keyState.keys = keys;
		keyState.probed = true;
		return collectAccessKeys();
	}

	// ---- Element inspector ----

	/* One element at a time: the one picked on the page, the one with focus,
	   or one reached through the breadcrumb. The panel shows what this
	   reports; the page holds the element, so the breadcrumb and the change
	   watcher need no selector that could match another element. */
	const INSPECT_CHANGE_CAP = 50;
	const INSPECT_NOTIFY_MS = 500;
	const INSPECT_NAME_CAP = 200;
	const INSPECT_VALUE_CAP = 80;
	const INSPECT_ANCESTOR_CAP = 5;
	// Roles that say where an element sits: landmarks, forms, dialogs, lists,
	// tables, groups and headings.
	const INSPECT_CONTEXT_ROLES = new Set([
		'banner', 'complementary', 'contentinfo', 'form', 'main', 'navigation', 'region', 'search',
		'dialog', 'alertdialog', 'list', 'table', 'grid', 'treegrid', 'group', 'radiogroup', 'heading',
	]);
	const INSPECT_ROLE_FALLBACK = { edit: 'textbox' };
	/* `listed` holds the elements of the page list the panel shows, row for
	   row, and `listSerial` stamps it, so a row index from an older list never
	   reaches another element. */
	const inspect = { el: null, ancestorEls: [], picking: null, watch: null, listed: [], listSerial: 0 };

	// The engine gives a frame no role; the inspector says it is one so its title is its name.
	function frameRole(el) {
		return el.matches('iframe, frame') ? 'iframe' : '';
	}

	function inspectRole(engine, el) {
		if (engine && engine.commons && engine.commons.aria && typeof engine.commons.aria.getRole === 'function') {
			try { return engine.commons.aria.getRole(el) || frameRole(el); } catch (err) { /* fall back to the element's own role */ }
		}
		const role = announceControlRole(el);
		return INSPECT_ROLE_FALLBACK[role] || role;
	}

	/* The text one of the engine's own readers gives for an element, or
	   nothing where it cannot read it. Those take the engine's virtual node. */
	function inspectAsk(engine, el) {
		const text = engine && engine.commons && engine.commons.text ? engine.commons.text : null;
		let vNode = null;
		try { vNode = engine && engine.utils ? engine.utils.getNodeFromTree(el) : null; } catch (err) { vNode = null; }
		return name => {
			if (!text || !vNode || typeof text[name] !== 'function') return '';
			try { return normalText(text[name](vNode), INSPECT_NAME_CAP); } catch (err) { return ''; }
		};
	}

	// The labels a table, row group, row, list or list item can be named by, never what it holds.
	function inspectStructuralName(engine, el) {
		const ask = inspectAsk(engine, el);
		return ScannerHelpers.structuralName({
			labelledby: ask('arialabelledbyText') || idRefs(el, 'aria-labelledby').map(ref => ref.textContent).join(' '),
			ariaLabel: el.getAttribute('aria-label'),
			native: ask('nativeTextAlternative'),
			title: el.getAttribute('title'),
		});
	}

	/* The name the inspector shows for an element of the given role, read with
	   the engine's virtual tree for its document. A role the browser names
	   only from labels takes no name from what it holds. */
	function inspectNameFrom(engine, el, cap, role) {
		if (!ScannerHelpers.roleNamedFromContents(role)) return normalText(inspectStructuralName(engine, el), cap);
		let spec = null;
		try {
			const text = engine && engine.commons && engine.commons.text ? engine.commons.text.accessibleText(el) : null;
			spec = typeof text === 'string' ? text : null;
		} catch (err) { spec = null; }
		return normalText(spec === null ? heuristicLabelText(el) : spec, cap);
	}

	/* The text each source would give on its own, so the shared chooser can
	   say which one the engine's name came from. The engine's text functions
	   take its virtual node; a source it cannot read gives nothing. */
	function inspectNameCandidates(el, engine, role) {
		const ask = inspectAsk(engine, el);
		const attr = name => normalText(el.getAttribute(name), INSPECT_NAME_CAP);
		const labelledBy = idRefs(el, 'aria-labelledby').map(ref => normalText(ref.textContent, INSPECT_NAME_CAP)).filter(Boolean).join(' ');
		const labelEl = el.labels && el.labels.length ? normalText(labelOwnText(el.labels[0]), INSPECT_NAME_CAP) : '';
		const contents = ScannerHelpers.roleNamedFromContents(role) ? ask('subtreeText') : '';
		const title = attr('title');
		const placeholder = el.matches('input, textarea') ? attr('placeholder') : '';
		// The engine's native text also covers a link's or button's own
		// contents, a placeholder and a title; text that one of those sources
		// gives belongs to it, and what is left is a caption, legend, figure
		// caption or a button input's value.
		let native = ask('nativeTextAlternative');
		if (native && [contents, title, placeholder].includes(native)) native = '';
		return {
			labelledby: ask('arialabelledbyText') || labelledBy,
			ariaLabel: attr('aria-label'),
			label: ask('labelText') || labelEl,
			alt: el.matches('img, area, input[type="image"]') ? attr('alt') : '',
			native,
			contents,
			title,
			placeholder,
		};
	}

	function inspectDescription(el, name) {
		const referenced = idRefs(el, 'aria-describedby').map(ref => normalText(ref.textContent, INSPECT_NAME_CAP)).filter(Boolean);
		if (referenced.length) return referenced.join(' ').slice(0, INSPECT_NAME_CAP);
		const own = normalText(el.getAttribute('aria-description'), INSPECT_NAME_CAP);
		if (own) return own;
		const title = normalText(el.getAttribute('title'), INSPECT_NAME_CAP);
		return title && title !== name ? title : '';
	}

	/* The spoken states announceControlStates gives, then the ones an
	   inspector adds. A word already said is not said twice. */
	function inspectStates(el, role) {
		const states = announceControlStates(el).slice();
		const add = word => { if (!states.includes(word)) states.push(word); };
		// Browsers before Chrome 119 throw on this pseudo-class; only this state is lost there.
		let userInvalid = false;
		try { userInvalid = el.matches(':user-invalid'); } catch (err) { /* unsupported pseudo-class */ }
		try {
			if (role === 'heading') {
				const level = el.getAttribute('aria-level') || (/^h[1-6]$/i.test(el.tagName) ? el.tagName.slice(1) : '');
				if (/^[1-6]$/.test(level)) add(`level ${level}`);
			}
			const invalid = el.getAttribute('aria-invalid');
			if (invalid === 'true' || invalid === 'grammar' || invalid === 'spelling' || userInvalid) add('invalid');
			const selected = el.getAttribute('aria-selected');
			if (selected === 'true' || (el.matches('option') && el.selected)) add('selected');
			else if (selected === 'false') add('not selected');
			const current = el.getAttribute('aria-current');
			if (current && current !== 'false') add(current === 'true' ? 'current' : `current ${current}`);
			if ((el.matches('input, textarea') && el.readOnly) || el.getAttribute('aria-readonly') === 'true') add('read only');
			if (el.matches(':disabled')) add('unavailable');
		} catch (err) { /* states are best effort */ }
		return states;
	}

	function inspectAncestors(el, engine) {
		const found = [];
		let node = el.parentElement;
		const root = el.ownerDocument.documentElement;
		while (node && node !== root && found.length < INSPECT_ANCESTOR_CAP) {
			const role = inspectRole(engine, node);
			if (INSPECT_CONTEXT_ROLES.has(role) && !ownNode(node)) {
				found.push({ el: node, role, name: inspectNameFrom(engine, node, INSPECT_VALUE_CAP, role) });
			}
			node = node.parentElement;
		}
		return found.reverse();
	}

	function inspectInside(el) {
		const shown = list => Array.from(list).filter(node => !ownNode(node) && isShown(node)).length;
		return {
			focusable: Array.from(el.querySelectorAll(FOCUSABLE_SELECTOR)).filter(node => !ownNode(node) && isFocusable(node) && isShown(node)).length,
			images: shown(el.querySelectorAll('img, [role="img"]')),
			headings: shown(el.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')),
		};
	}

	/* Everything the panel shows about one element, read in one synchronous
	   burst so the engine's virtual tree serves every call. */
	function inspectReport(el) {
		const engine = namingEngine(el.ownerDocument);
		const role = inspectRole(engine, el);
		const name = inspectNameFrom(engine, el, INSPECT_NAME_CAP, role);
		const ancestors = inspectAncestors(el, engine);
		return {
			ancestorEls: ancestors.map(item => item.el),
			report: {
				selector: cssPath(el),
				html: snippetOf(el, 200),
				tag: el.tagName.toLowerCase(),
				role,
				name,
				nameSource: ScannerHelpers.chooseNameSource(name, inspectNameCandidates(el, engine, role)),
				description: inspectDescription(el, name),
				states: inspectStates(el, role),
				ancestors: ancestors.map(item => ({ role: item.role, name: item.name })),
				inside: inspectInside(el),
			},
		};
	}

	function inspectElement(el) {
		stopInspectWatch();
		const read = inspectReport(el);
		inspect.el = el;
		inspect.ancestorEls = read.ancestorEls;
		startInspectWatch(el);
		return read.report;
	}

	// ---- Picking ----

	function stopPicking(tellPanel) {
		const picking = inspect.picking;
		if (!picking) return false;
		inspect.picking = null;
		picking.listeners.forEach(([type, handler, options]) => window.removeEventListener(type, handler, options));
		picking.outline.remove();
		if (tellPanel) notifyPanel({ type: picking.onPicked ? 'helper:tab-start-pick-ended' : 'helper:inspect-pick-ended' });
		return true;
	}

	/* The outline is an own node with no pointer events, so the page's styles
	   are never touched. A click is kept from the page in the capture phase
	   on the window, the first target of an event, together with the pointer
	   events around it, so choosing an element never activates it. A page
	   listener on the window that was added earlier still runs first.
	   Picking ends after one pick or on Escape. */
	function startPicking(onPicked) {
		stopPicking(false);
		const outline = document.createElement('div');
		outline.id = INSPECT_ID;
		outline.setAttribute('aria-hidden', 'true');
		styleBlock(outline, {
			'position': 'fixed', 'display': 'none', 'pointer-events': 'none', 'z-index': Z_INDEX,
			'box-sizing': 'border-box', 'border': `3px solid ${annotationLook.hex}`,
			'box-shadow': `0 0 0 2px ${annotationLook.glow}`, 'background': annotationLook.fill,
			'outline': `2px solid ${annotationLook.band}`, 'outline-offset': '2px', 'forced-color-adjust': 'none',
		});
		document.documentElement.appendChild(outline);
		let hovered = null;
		const targetOf = event => {
			const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
			const first = path.find(node => node instanceof Element) || (event.target instanceof Element ? event.target : null);
			return first && !ownNode(first) ? first : null;
		};
		const place = el => {
			hovered = el;
			if (!el || !el.isConnected) { styleBlock(outline, { 'display': 'none' }); return; }
			const rect = el.getBoundingClientRect();
			styleBlock(outline, { 'display': 'block', 'left': `${rect.left}px`, 'top': `${rect.top}px`, 'width': `${rect.width}px`, 'height': `${rect.height}px` });
		};
		const onOver = event => place(targetOf(event));
		const onReposition = () => { if (hovered) place(hovered); };
		const swallow = event => {
			if (!targetOf(event)) return;
			event.preventDefault();
			event.stopPropagation();
			event.stopImmediatePropagation();
		};
		const choose = (el, event) => {
			if (onPicked) {
				const start = event.composedPath().find(node => node instanceof Element && typeof node.focus === 'function'
					&& (node.tabIndex >= 0 || node.isContentEditable) && !ownNode(node) && !node.matches(':disabled'));
				if (!start) return;
				stopPicking(false);
				onPicked(start);
				return;
			}
			stopPicking(false);
			const report = inspectElement(el);
			notifyPanel({ type: 'helper:inspect-picked', report, listIndex: listIndexOf(el) });
		};
		const onClick = event => {
			const el = targetOf(event);
			if (!el) return;
			swallow(event);
			choose(el, event);
		};
		const onKey = event => {
			if (onPicked && event.key === 'Enter') {
				const el = targetOf(event);
				if (el) { swallow(event); choose(el, event); }
				return;
			}
			if (event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			stopPicking(true);
		};
		const listeners = [
			['mouseover', onOver, true], ['pointerover', onOver, true],
			['pointerdown', swallow, true], ['mousedown', swallow, true], ['pointerup', swallow, true], ['mouseup', swallow, true],
			['click', onClick, true], ['keydown', onKey, true],
			['scroll', onReposition, { capture: true, passive: true }],
		];
		listeners.forEach(([type, handler, options]) => window.addEventListener(type, handler, options));
		inspect.picking = { outline, listeners, onPicked };
		return { ok: true, picking: true };
	}

	// ---- Watching for changes ----

	function stopInspectWatch() {
		const watch = inspect.watch;
		if (!watch) return;
		inspect.watch = null;
		watch.observer.disconnect();
		if (watch.timer) clearTimeout(watch.timer);
	}

	function watchedChange(record, el) {
		const target = record.target;
		const host = target.nodeType === 1 ? target : target.parentElement;
		if (!host || !el.contains(host) || ownNode(host)) return null;
		if (record.type === 'attributes') {
			const before = record.oldValue;
			const after = target.getAttribute(record.attributeName);
			return before === after ? null : { kind: 'attribute', name: record.attributeName, before: before === null ? null : normalText(before, INSPECT_VALUE_CAP), after: after === null ? null : normalText(after, INSPECT_VALUE_CAP) };
		}
		if (record.type === 'characterData') {
			const before = normalText(record.oldValue, INSPECT_VALUE_CAP);
			const after = normalText(target.data, INSPECT_VALUE_CAP);
			return before === after ? null : { kind: 'text', before, after };
		}
		const pageNode = node => !(node.nodeType === 1 && ownNode(node));
		const added = Array.from(record.addedNodes).filter(pageNode).length;
		const removed = Array.from(record.removedNodes).filter(pageNode).length;
		return added || removed ? { kind: 'children', added, removed } : null;
	}

	/* The watcher sees the whole document so it can tell when the element
	   leaves the page, and the element's own shadow root, which the document
	   observer does not reach. It counts only what happens inside the element
	   and never what the Scanner's own nodes do. The panel hears of changes
	   at most twice a second, with the latest of them and a fresh reading. */
	function startInspectWatch(el) {
		const watch = { el, count: 0, changes: [], timer: 0, observer: null };
		const flush = () => {
			watch.timer = 0;
			if (inspect.watch !== watch) return;
			if (!el.isConnected) {
				stopInspectWatch();
				notifyPanel({ type: 'helper:inspect-gone' });
				return;
			}
			const read = inspectReport(el);
			inspect.ancestorEls = read.ancestorEls;
			notifyPanel({ type: 'helper:inspect-changes', count: watch.count, changes: watch.changes.slice(), report: read.report });
		};
		watch.observer = new MutationObserver(records => {
			let removal = false;
			records.forEach(record => {
				if (record.type === 'childList' && record.removedNodes.length) removal = true;
				const change = watchedChange(record, el);
				if (!change) return;
				watch.count += 1;
				watch.changes.push(change);
				if (watch.changes.length > INSPECT_CHANGE_CAP) watch.changes.shift();
			});
			if (removal && !el.isConnected) {
				stopInspectWatch();
				notifyPanel({ type: 'helper:inspect-gone' });
				return;
			}
			if (!watch.timer && watch.count) watch.timer = setTimeout(flush, INSPECT_NOTIFY_MS);
		});
		const options = { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true };
		watch.observer.observe(document.documentElement, options);
		const root = el.getRootNode();
		if (root instanceof ShadowRoot) watch.observer.observe(root, options);
		if (el.ownerDocument !== document) watch.observer.observe(el.ownerDocument.documentElement, options);
		inspect.watch = watch;
	}

	// The focused element, looking inside open shadow roots.
	function inspectFocusedElement() {
		let el = document.activeElement;
		while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
		if (!el || el === document.body || el === document.documentElement || ownNode(el)) return null;
		return el;
	}

	// ---- Listing the whole page ----

	/* Every element with a role of its own that the browser exposes to
	   assistive technology, in document order, as the engine reads the page:
	   the top document, same-origin frames and open shadow roots. A frame is a
	   row with its own name and its document's rows below it; a frame from
	   another origin is a row with nothing below it. Hidden elements, anything
	   the Scanner put on the page, and what is inside them, are left out. Each
	   document gets the engine's tree for its own walk and gives it back at
	   once; where the engine already holds a tree (a scan is running) nothing
	   is listed. The first INSPECT_TREE_ROW_CAP rows carry their states; the
	   counts cover every element. */
	const INSPECT_LIST_NO_ROLE = new Set(['', 'none', 'presentation', 'generic']);
	const INSPECT_LIST_FRAME_CAP = 50;

	function listIndexOf(el) {
		return inspect.listed.length ? inspect.listed.indexOf(el) : -1;
	}

	function releaseInspectList() {
		inspect.listed = [];
		inspect.listSerial += 1;
		return { ok: true };
	}

	// The elements an element has once shadow trees and slots are flattened.
	function listChildren(node) {
		if (node.shadowRoot) return Array.from(node.shadowRoot.children);
		if (node.localName === 'slot' && typeof node.assignedElements === 'function') {
			const assigned = node.assignedElements();
			if (assigned.length) return assigned;
		}
		return Array.from(node.children);
	}

	// Hidden by the page's own markup or styles, which hides the element and all it holds.
	function listHidden(node, style) {
		return style.display === 'none' || node.hasAttribute('hidden')
			|| node.getAttribute('aria-hidden') === 'true' || node.inert === true;
	}

	function listRole(engine, node) {
		let role = '';
		try { role = String(engine.commons.aria.getRole(node) || '').trim().toLowerCase() || frameRole(node); } catch (err) { return ''; }
		return INSPECT_LIST_NO_ROLE.has(role) ? '' : role;
	}

	/* Whether the browser exposes the element to assistive technology, by the
	   engine's own answer: it knows what styles alone do not show, such as the
	   closed content of a details element. Where it cannot answer, an element
	   the page hides with visibility is not exposed. */
	function listExposed(engine, node, style) {
		try {
			const vNode = engine.utils.getNodeFromTree(node);
			if (vNode) return !!engine.commons.dom.isVisibleToScreenReaders(vNode);
		} catch (err) { /* decided by the style below */ }
		return style.visibility !== 'hidden';
	}

	/* One document's walk. A record is a listed element with its children; a
	   frame is a record whose children are its own document's, and a document's
	   root and body are not records. An element that holds back what it contains
	   with content-visibility is a record and what it holds is left out. */
	function listDocument(engine, doc, parent, queue) {
		const view = doc.defaultView;
		const stack = [{ node: doc.documentElement, parent }];
		while (stack.length) {
			const item = stack.pop();
			const node = item.node;
			if (ownNode(node)) continue;
			let style;
			try { style = view.getComputedStyle(node); } catch (err) { continue; }
			if (listHidden(node, style)) continue;
			const role = node === doc.documentElement || node === doc.body ? '' : listRole(engine, node);
			const exposed = !!role && listExposed(engine, node, style);
			let holder = item.parent;
			if (exposed) {
				const name = inspectNameFrom(engine, node, INSPECT_NAME_CAP, role);
				if (ScannerHelpers.inspectTreeListsRow(role, name)) {
					holder = { el: node, role, name, children: [] };
					item.parent.children.push(holder);
				}
			}
			if (style.contentVisibility === 'hidden') continue;
			if (node.localName === 'iframe' || node.localName === 'frame') {
				let inner = null;
				try { inner = exposed ? node.contentDocument : null; } catch (err) { inner = null; }
				if (inner && inner.documentElement) queue.push({ doc: inner, parent: holder });
				continue;
			}
			const kids = listChildren(node);
			for (let index = kids.length - 1; index >= 0; index -= 1) stack.push({ node: kids[index], parent: holder });
		}
	}

	function listPage() {
		const engine = window.axe;
		const unavailable = { ok: true, unavailable: true };
		if (!engine || !engine.commons || !engine.commons.aria || !engine.commons.text || typeof engine.setup !== 'function') return unavailable;
		const top = { children: [] };
		const queue = [{ doc: document, parent: top }];
		for (let walked = 0; queue.length && walked < INSPECT_LIST_FRAME_CAP; walked += 1) {
			const next = queue.shift();
			try {
				engine.setup(next.doc.documentElement);
			} catch (err) {
				if (next.doc === document) return unavailable;
				continue;
			}
			try { listDocument(engine, next.doc, next.parent, queue); } finally {
				try { engine.teardown(); } catch (err) { /* nothing left to release */ }
			}
		}
		const rows = [];
		const listed = [];
		let total = 0;
		let unnamed = 0;
		const pending = [];
		for (let index = top.children.length - 1; index >= 0; index -= 1) pending.push({ record: top.children[index], depth: 1 });
		while (pending.length) {
			const { record, depth } = pending.pop();
			let childDepth = depth;
			if (record.el) {
				total += 1;
				if (!record.name && ScannerHelpers.roleNeedsName(record.role)) unnamed += 1;
				if (rows.length < ScannerHelpers.INSPECT_TREE_ROW_CAP) {
					listed.push(record.el);
					rows.push({ role: record.role, name: record.name, states: inspectStates(record.el, record.role), depth });
				}
				childDepth = depth + 1;
			}
			for (let index = record.children.length - 1; index >= 0; index -= 1) pending.push({ record: record.children[index], depth: childDepth });
		}
		inspect.listed = listed;
		inspect.listSerial += 1;
		return { ok: true, rows, total, unnamed, serial: inspect.listSerial };
	}

	function stopInspecting() {
		stopPicking(false);
		stopInspectWatch();
		inspect.el = null;
		inspect.ancestorEls = [];
		releaseInspectList();
		return { ok: true };
	}

	if (IS_TOP_FRAME) window.addEventListener('pagehide', () => { stopPicking(false); stopInspectWatch(); });

	// A page in a background tab is not being picked from or watched; the panel follows the active tab.
	if (IS_TOP_FRAME) {
		document.addEventListener('visibilitychange', () => {
			if (!document.hidden) return;
			stopPicking(true);
			stopInspectWatch();
		});
	}

	// ---- Message routing ----

	chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
		if (!message || typeof message.type !== 'string' || !message.type.startsWith('helper:')) return undefined;
		switch (message.type) {
			case 'helper:ping':
				sendResponse({ ok: true });
				return undefined;
			case 'helper:focus-element':
				/* Re-enacting a stop recorded in another frame would run its
				   selector against the wrong document — and could move focus
				   to whatever happened to match. A stop carries the token of
				   the frame that recorded it; every other frame disowns it
				   and touches nothing. */
				if (message.frame && message.frame !== FRAME_TOKEN) { sendResponse({ ok: false, notThisFrame: true }); return undefined; }
				try { sendResponse(focusElement(message.selector)); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:ruler-start':
				sendResponse(startRuler());
				return undefined;
			case 'helper:tab-pick':
				sendResponse(startPicking(el => {
					recorderStartElement = el;
					notifyPanel({ type: 'helper:tab-start-picked', name: accessibleName(el) || ScannerHelpers.controlRoleLabel({ tag: el.localName }) });
				}));
				return undefined;
			case 'helper:tab-pick-cancel':
				stopPicking(true);
				sendResponse({ ok: true });
				return undefined;
			case 'helper:tab-start':
				sendResponse(startRecorder({ explicit: !!message.explicit, resetPageTabStart: !!message.resetPageTabStart, picked: !!message.picked }));
				return undefined;
			case 'helper:tab-stop':
				sendResponse(stopRecorder());
				return undefined;
			case 'helper:tab-keep':
				applyKeptStops(message.removed);
				sendResponse({ ok: true });
				return undefined;
			case 'helper:tab-status':
				sendResponse({ ok: true, recording: recorder.active, explicit: recorder.explicit, recordingId, stops: sequenceStops(), pageHasFocus: document.hasFocus() });
				return undefined;
			// ---- Cross-frame recorder traffic (never sent by the panel) ----
			case 'helper:tab-adopt':
				// A child frame's stop arriving at the aggregator. The reply
				// is the number the child badges its own document with.
				if (!IS_TOP_FRAME || !recorder.active || !message.stop) { sendResponse({ ok: false }); return undefined; }
				try {
					const order = adoptStop(message.stop);
					// order 0 means the aggregator kept the real stop instead
					// of this doorway: final, so the frame does not retry.
					sendResponse({ ok: true, order, dropped: order === 0 });
				} catch (err) { sendResponse({ ok: false }); }
				return undefined;
			case 'helper:tab-stop-update':
				if (!IS_TOP_FRAME) { sendResponse({ ok: false }); return undefined; }
				try { sendResponse(adoptStopUpdate(message.uid, message.fields)); } catch (err) { sendResponse({ ok: false }); }
				return undefined;
			case 'helper:tab-renumber':
				try { applyRenumber(message); } catch (err) { /* this frame's badges are cosmetic */ }
				sendResponse({ ok: true });
				return undefined;
			case 'helper:tab-expected':
				try { sendResponse(collectTabbables()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:structure-collect':
				try { sendResponse(collectStructure()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:announce-collect':
				try { sendResponse(collectAnnouncements()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:inventory-collect':
				try { sendResponse(collectInventory(message.kind)); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:bypass-collect':
				try { sendResponse(collectBypass()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			// The language and link readings only read the page.
			case 'helper:language-collect':
				try { sendResponse(Object.assign(ScannerTextLanguage.collectLanguage(document), { url: location.href })); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:link-collect':
				try { sendResponse(Object.assign(collectLinkReadingDeep(), { url: location.href })); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:structure-overlay':
				try { sendResponse(drawStructureOverlay(message.kind || 'both')); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:targets-scan':
				try { sendResponse(scanTargets(message.draw !== false)); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:spacing-apply':
				applyTextSpacing().then(sendResponse).catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'helper:spacing-remove':
				sendResponse(removeTextSpacing());
				return undefined;
			case 'helper:reading-order-overlay':
				try { sendResponse(drawReadingOrderOverlay()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:tables-collect':
				try { sendResponse(collectTables()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:media-collect':
				try { sendResponse(collectMedia()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:inspect-pick-start':
				try { sendResponse(startPicking()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:inspect-pick-stop':
				sendResponse({ ok: true, stopped: stopPicking(false) });
				return undefined;
			case 'helper:inspect-focused':
				try {
					const el = inspectFocusedElement();
					const report = el ? inspectElement(el) : null;
					sendResponse({ ok: true, report, listIndex: el ? listIndexOf(el) : -1 });
				} catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:inspect-ancestor':
				try {
					const el = inspect.ancestorEls[Number(message.index)];
					const found = el && el.isConnected ? el : null;
					sendResponse({ ok: true, report: found ? inspectElement(found) : null, listIndex: found ? listIndexOf(found) : -1 });
				} catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:inspect-list':
				try { sendResponse(message.release ? releaseInspectList() : listPage()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:inspect-listed':
				try {
					const el = message.serial === inspect.listSerial ? inspect.listed[Number(message.index)] : null;
					sendResponse({ ok: true, report: el && el.isConnected ? inspectElement(el) : null });
				} catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:inspect-stop':
				sendResponse(stopInspecting());
				return undefined;
			case 'helper:live-collect':
				try { sendResponse(collectLiveRegions()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:live-watch-start':
				try { sendResponse(startLiveWatch()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:live-watch-stop':
				try { sendResponse(stopLiveWatch()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:hover-collect':
				try { sendResponse(collectHoverCandidates()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:hover-probe':
				probeHoverContent().then(sendResponse).catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'helper:keys-collect':
				try { sendResponse(collectAccessKeys()); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:keys-probe':
				probeCharKeys().then(sendResponse).catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
				return true;
			case 'helper:ways-collect':
				try { sendResponse({ ok: true, ways: ScannerConsistency.collectWays(document) }); } catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
				return undefined;
			case 'helper:greyscale-apply':
				sendResponse(applyPageView('greyscale'));
				return undefined;
			case 'helper:pageview-apply':
				sendResponse(applyPageView(message.mode));
				return undefined;
			case 'helper:pageview-suspend':
				sendResponse(suspendPageView());
				return undefined;
			case 'helper:pageview-resume':
				sendResponse(resumePageView(message.token));
				return undefined;
			// Turns off whichever page view is on, not only greyscale.
			case 'helper:greyscale-remove':
				sendResponse(removePageView());
				return undefined;
			case 'helper:display-record':
				sendResponse(recordDisplay(message.settings, message.style));
				return undefined;
			case 'helper:display-suspend':
				sendResponse(suspendDisplay());
				return undefined;
			case 'helper:display-resume':
				sendResponse(resumeDisplay(message.serial));
				return undefined;
			case 'scanner:annotation-style':
				// The content script answers this message; this side only
				// takes the new look and repaints the marks it holds.
				takeAnnotationSettings(message.settings);
				restyleMarks();
				return undefined;
			case 'helper:recorder-key':
				recorderKey = message.key;
				updateRecordingKeyHint();
				return undefined;
			case 'helper:annotate':
				(async () => {
					try {
						drawAnnotationCard(message.payload || {});
						await waitForPaint();
						sendResponse({ ok: true });
					} catch (err) {
						// Without this the worker's capture await would hang
						// forever on a draw failure.
						sendResponse({ ok: false, error: String(err && err.message || err) });
					}
				})();
				return true;
			case 'helper:focus-picture-hold':
				sendResponse(holdForFocusPicture());
				return undefined;
			case 'helper:focus-picture-release':
				sendResponse(releaseFocusPicture());
				return undefined;
			case 'helper:bar-conceal':
				concealRecordingBar(true);
				sendResponse({ ok: true });
				return undefined;
			case 'helper:bar-reveal':
				concealRecordingBar(false);
				sendResponse({ ok: true });
				return undefined;
			case 'helper:annotate-clear':
				clearAnnotation();
				sendResponse({ ok: true });
				return undefined;
			case 'helper:overlay-status':
				// Everything helper:clear and the spacing and page view removals
				// take off this document, and the display changes; `view` is the page view
				// that is on, also while a measure has set it aside (`suspended`), and
				// `display` the settings the display changes were applied with.
				sendResponse({ ok: true, drawn: overlayHasMarks() || [ANNOT_ID, RECORDING_BAR_ID, SPACING_STYLE_ID, PAGE_VIEW_STYLE_ID, INSPECT_ID].some(id => !!document.getElementById(id)) || !!displayState, view: currentPageView(), suspended: pageViewSuspended(), display: currentDisplay(), displayStyle: displayState?.style, displaySuspended: displaySuspended() });
				return undefined;
			case 'helper:clear':
				if (recorder.active) stopRecorder();
				stopPicking(false);
				stopInspectWatch();
				stopLiveWatch();
				releaseInspectList();
				clearOverlay();
				clearAnnotation();
				removeRecordingBar();
				removePageView();
				// The recorded stops themselves survive: clearing removes the
				// drawing, and the guided review still reports what the page
				// recorded (reviewHasEvidence reads them back).
				sendResponse({ ok: true });
				return undefined;
			default:
				return undefined;
		}
	});
}());
