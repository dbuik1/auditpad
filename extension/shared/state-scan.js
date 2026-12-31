/* Auditpad Scanner: page-state detection logic (page-state scans).
   When content opens on an audited page (a dialog, a menu, a pop-up, an
   expanded section, a selected tab, shown errors), the Scanner can scan
   the page in that state and keep only what the page and any other
   scanned state open at the same moment do not already hold. This module holds the pure parts:
   structural candidate finding for overlay and in-place states, closed
   triggers that may open more content, trigger linking, state naming and
   identity, the dedupe against the holders, the page-record state entry
   upsert, and the per-tab bookkeeping reducer the worker drives.
   Layout gating (visible boxes, the large fixed-overlay heuristic) lives
   in the content script: shared detection stays layout-free, so nothing
   here may rely on getBoundingClientRect or computed style. Wording comes
   from the caller (the worker reads the copy catalogue); this module holds
   no interface text.
   Pure DOM/data logic, no browser-only APIs: runs as a content-script
   dependency in a real page and inside a Node/jsdom smoke test. Loadable
   in the browser (global `ScannerStateScan`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./finding.js'));
	} else {
		root.ScannerStateScan = factory(root.ScannerFinding);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerFinding) {
	'use strict';

	/* ---- Kinds ----
	   Overlay kinds cover the page and are offered one at a time; in-place
	   kinds change part of the page and are listed, never announced one by
	   one. 'view' is the fixed reflow and text-resize scans, 'manual' a
	   state the auditor named with nothing detected. */
	const OVERLAY_KINDS = Object.freeze(['dialog', 'menu', 'popover', 'listbox', 'overlay']);
	const IN_PLACE_KINDS = Object.freeze(['disclosure', 'tab', 'errors', 'message', 'tooltip']);
	const STATE_KINDS = Object.freeze(OVERLAY_KINDS.concat(IN_PLACE_KINDS, ['view', 'manual']));

	function isOverlayKind(kind) {
		return OVERLAY_KINDS.indexOf(kind) !== -1;
	}
	function isKnownKind(kind) {
		return STATE_KINDS.indexOf(kind) !== -1;
	}

	// Passing states: listed while open, never remembered as seen, never
	// counted and never proposed as the next state to scan.
	const TRANSIENT_KINDS = Object.freeze(['message', 'tooltip']);
	function isTransientKind(kind) {
		return TRANSIENT_KINDS.indexOf(kind) !== -1;
	}

	// The states a page remembers as seen; the oldest go first.
	const SEEN_CAP = 100;

	// Structural overlay candidates. The large fixed-overlay heuristic is
	// deliberately absent: it needs layout, so the content script owns it.
	const CANDIDATE_SELECTORS = [
		'dialog[open]',
		'[role="dialog"]',
		'[role="alertdialog"]',
		'[aria-modal="true"]',
		'[role="menu"]',
	];

	const HINT_CAP = 40;

	function roleOf(el) {
		return ((el && el.getAttribute && el.getAttribute('role')) || '').trim().toLowerCase();
	}

	function attr(el, name) {
		return ((el && el.getAttribute && el.getAttribute(name)) || '').trim();
	}

	function safeAll(scope, selector) {
		if (!scope || typeof scope.querySelectorAll !== 'function') return [];
		try {
			return Array.prototype.slice.call(scope.querySelectorAll(selector));
		} catch (err) {
			return []; // an unsupported selector must never break detection
		}
	}

	function safeMatches(el, selector) {
		try {
			return !!(el && typeof el.matches === 'function' && el.matches(selector));
		} catch (err) {
			return null; // the engine does not know the selector
		}
	}

	function isOwn(el, isOwnNode) {
		if (typeof isOwnNode !== 'function') return false;
		try {
			return !!isOwnNode(el);
		} catch (err) {
			return false; // a throwing predicate must not break detection
		}
	}

	function rootOf(el, doc) {
		const node = el && typeof el.getRootNode === 'function' ? el.getRootNode() : null;
		return node && typeof node.querySelectorAll === 'function' ? node : doc;
	}

	function byId(scope, id) {
		if (!id || !scope) return null;
		if (typeof scope.getElementById === 'function') return scope.getElementById(id);
		const found = safeAll(scope, `[id="${String(id).replace(/["\\]/g, '\\$&')}"]`);
		return found[0] || null;
	}

	// Page text is read up to this many characters: a name, an anchor or a
	// label never needs more, and a page may hold megabytes in one node.
	const READ_CAP = 4000;

	function collapse(text) {
		return String(text || '').slice(0, READ_CAP).replace(/\s+/g, ' ').trim();
	}

	function capLength(text) {
		// Cap at 60 characters, ellipsis included: the same clipping shape
		// as the walker's instance labels.
		const value = String(text || '');
		return value.length > 60 ? `${value.slice(0, 59).replace(/\s+$/, '')}…` : value;
	}

	// Run fn over each item; an item whose properties throw is skipped, so
	// one hostile element never stops detection of the rest.
	function eachSafe(list, fn) {
		(Array.isArray(list) ? list : []).forEach((item, index) => {
			try {
				fn(item, index);
			} catch (err) { /* skip this element only */ }
		});
	}

	/* ---- Typed text ----
	   What a person typed into a field is theirs, never a state's name or
	   identity: it may be personal data and it changes with every key. */
	const FIELD_ROLES = ['combobox', 'textbox', 'searchbox', 'listbox', 'spinbutton', 'slider'];
	const VALUE_NAMED_TYPES = ['button', 'submit', 'reset'];

	function isEditable(el) {
		if (!el || typeof el.getAttribute !== 'function') return false;
		if (el.isContentEditable === true) return true;
		const editable = el.getAttribute('contenteditable');
		return editable !== null && String(editable).toLowerCase() !== 'false';
	}

	function isFieldLike(el) {
		if (!el || typeof el.getAttribute !== 'function') return false;
		const tag = String(el.tagName || '').toLowerCase();
		if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
		if (isEditable(el)) return true;
		return FIELD_ROLES.indexOf(roleOf(el).split(/\s+/)[0]) !== -1;
	}

	// The current values of the fields in a document or shadow root, two
	// characters or longer, so text that echoes them can drop them.
	function fieldValues(scope) {
		const values = [];
		safeAll(scope, 'input, textarea').slice(0, 200).forEach(field => {
			try {
				const type = String(field.getAttribute('type') || '').toLowerCase();
				if (VALUE_NAMED_TYPES.indexOf(type) !== -1 || type === 'hidden' || type === 'checkbox' || type === 'radio') return;
				const value = collapse(field.value);
				if (value.length >= 2) values.push(value);
			} catch (err) { /* an unreadable field echoes nothing */ }
		});
		return values.sort((a, b) => b.length - a.length);
	}

	/* An element's text as a page shows it, without typed text: the
	   subtrees of fields and editable regions are skipped, and any current
	   field value the text echoes is dropped. Read up to READ_CAP
	   characters. */
	function pageText(el, doc) {
		if (!el || isFieldLike(el)) return '';
		let text = '';
		const stack = [el];
		while (stack.length && text.length < READ_CAP) {
			const node = stack.pop();
			if (node.nodeType === 3) {
				text += node.nodeValue || '';
				continue;
			}
			if (node !== el && node.nodeType === 1 && isFieldLike(node)) continue;
			const children = node.childNodes || [];
			for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
		}
		let value = collapse(text);
		if (!value) return '';
		const values = fieldValues(rootOf(el, doc || el.ownerDocument));
		if (doc && rootOf(el, doc) !== doc) fieldValues(doc).forEach(v => values.push(v));
		values.forEach(typed => {
			if (value.indexOf(typed) !== -1) value = collapse(value.split(typed).join(' '));
		});
		return value;
	}

	/* Best-effort short name for a state container: aria-label, then the
	   joined text of aria-labelledby references, then the first heading
	   inside, then the title attribute. Whitespace collapsed, capped at 60
	   characters. Returns '' when nothing names the element. */
	function stateName(el, doc) {
		if (!el || typeof el.getAttribute !== 'function') return '';

		const ariaLabel = collapse(el.getAttribute('aria-label'));
		if (ariaLabel) return capLength(ariaLabel);

		const labelled = labelledByText(el, doc);
		if (labelled) return capLength(labelled);

		if (typeof el.querySelector === 'function') {
			const heading = el.querySelector('h1, h2, h3, h4, h5, h6');
			const headingText = heading ? pageText(heading, doc) : '';
			if (headingText) return capLength(headingText);
		}

		const title = collapse(el.getAttribute('title'));
		if (title) return capLength(title);

		return '';
	}

	// The joined page text of an element's aria-labelledby references,
	// typed text left out.
	function labelledByText(el, doc) {
		const labelledBy = collapse(el.getAttribute('aria-labelledby'));
		if (!labelledBy) return '';
		const scope = rootOf(el, doc || el.ownerDocument);
		return collapse(labelledBy.split(/\s+/).map(id => {
			const ref = byId(scope, id) || byId(doc, id);
			return ref ? pageText(ref, doc) : '';
		}).join(' '));
	}

	// The text of the label elements a field is associated with.
	function associatedLabelText(el, doc) {
		const labels = [];
		try {
			if (el.labels && typeof el.labels.length === 'number') {
				for (let i = 0; i < el.labels.length; i += 1) labels.push(el.labels[i]);
			}
		} catch (err) { /* no label list */ }
		if (!labels.length) {
			const id = attr(el, 'id');
			const scope = rootOf(el, doc || el.ownerDocument);
			if (id) safeAll(scope, 'label[for]').forEach(label => { if (attr(label, 'for') === id) labels.push(label); });
			const wrapping = typeof el.closest === 'function' ? el.closest('label') : null;
			if (wrapping && labels.indexOf(wrapping) === -1) labels.push(wrapping);
		}
		return collapse(labels.map(label => pageText(label, doc)).join(' '));
	}

	/* A control's own short name, capped at 60 characters. A field,
	   editable region or field-like role takes its name only from
	   aria-label, aria-labelledby, an associated label, title or
	   placeholder, never from what was typed into it; any other control
	   also falls back to its page text, and a button-type input to its
	   value. Used for triggers, tabs and hints. */
	function controlName(el, doc) {
		if (!el || typeof el.getAttribute !== 'function') return '';
		const ariaLabel = collapse(el.getAttribute('aria-label'));
		if (ariaLabel) return capLength(ariaLabel);
		const labelled = labelledByText(el, doc);
		if (labelled) return capLength(labelled);
		const tag = String(el.tagName || '').toLowerCase();
		if (isFieldLike(el)) {
			const type = String(el.getAttribute('type') || '').toLowerCase();
			if (tag === 'input' && VALUE_NAMED_TYPES.indexOf(type) !== -1) {
				const value = collapse(el.getAttribute('value'));
				if (value) return capLength(value);
			}
			return capLength(associatedLabelText(el, doc)
				|| collapse(el.getAttribute('title'))
				|| collapse(el.getAttribute('placeholder')));
		}
		const own = pageText(el, doc);
		if (own) return capLength(own);
		return capLength(collapse(el.getAttribute('title') || el.getAttribute('alt') || ''));
	}

	const IMPLICIT_ROLES = { button: 'button', summary: 'button', select: 'combobox', textarea: 'textbox' };
	function controlRole(el) {
		const explicit = roleOf(el);
		if (explicit) return explicit.split(/\s+/)[0];
		const tag = String(el && el.tagName || '').toLowerCase();
		if (tag === 'a') return attr(el, 'href') ? 'link' : '';
		if (tag === 'input') {
			const type = attr(el, 'type').toLowerCase() || 'text';
			return ['button', 'submit', 'reset', 'image'].indexOf(type) !== -1 ? 'button' : type === 'checkbox' ? 'checkbox' : 'textbox';
		}
		return IMPLICIT_ROLES[tag] || '';
	}

	function triggerFrom(el, doc) {
		if (!el) return null;
		return { el, name: controlName(el, doc), role: controlRole(el) };
	}

	function idRefMatches(value, id) {
		return !!id && collapse(value).split(' ').indexOf(id) !== -1;
	}

	/* Read-only trigger linking for an open container: aria-controls or
	   aria-owns naming it, popovertarget, commandfor, a tab its
	   aria-labelledby points at, the summary of a details element, and
	   finally the element whose aria-expanded last turned true
	   (options.lastExpanded, kept by the content script). Returns
	   { el, name, role } or null. */
	function linkTrigger(container, doc, options) {
		if (!container) return null;
		const scope = rootOf(container, doc);
		const id = attr(container, 'id');
		if (String(container.tagName || '').toLowerCase() === 'details') {
			const summary = Array.prototype.find.call(container.children || [], child => String(child.tagName).toLowerCase() === 'summary');
			if (summary) return triggerFrom(summary, doc);
		}
		if (id) {
			const scopes = scope === doc ? [doc] : [scope, doc];
			for (let s = 0; s < scopes.length; s += 1) {
				const controller = safeAll(scopes[s], '[aria-controls], [aria-owns], [popovertarget], [commandfor]').find(el => el !== container
					&& (idRefMatches(el.getAttribute('aria-controls'), id)
						|| idRefMatches(el.getAttribute('aria-owns'), id)
						|| attr(el, 'popovertarget') === id
						|| attr(el, 'commandfor') === id));
				if (controller) return triggerFrom(controller, doc);
			}
		}
		const labelledBy = collapse(attr(container, 'aria-labelledby')).split(' ').filter(Boolean);
		for (let i = 0; i < labelledBy.length; i += 1) {
			const ref = byId(scope, labelledBy[i]) || byId(doc, labelledBy[i]);
			if (ref && roleOf(ref) === 'tab') return triggerFrom(ref, doc);
		}
		const last = options && options.lastExpanded;
		if (last && last !== container && attr(last, 'aria-expanded') === 'true') return triggerFrom(last, doc);
		return null;
	}

	function kindForRole(role, fallback) {
		if (role === 'menu' || role === 'menubar') return 'menu';
		if (role === 'listbox') return 'listbox';
		if (role === 'dialog' || role === 'alertdialog') return 'dialog';
		return fallback;
	}

	/* Find the structural overlay candidates in a document or shadow root:
	   open <dialog> elements, ARIA dialogs/alertdialogs, aria-modal
	   containers, ARIA menus, shown popovers and listbox pop-ups of an
	   expanded combobox. Elements matched by several selectors appear once.
	   The optional isOwnNode(el) predicate excludes the Scanner's own layers
	   so the tool can never offer to scan itself. options.lastExpanded feeds
	   trigger linking. Returns [{ el, kind, role, trigger }]: kind is 'menu'
	   for ARIA menus, 'popover' for a shown popover with no dialog, menu or
	   listbox role, 'listbox' for a combobox pop-up and 'dialog' otherwise. */
	function findStateCandidates(doc, isOwnNode, options) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return [];
		const seen = new Set();
		const candidates = [];
		function add(el, kind) {
			if (seen.has(el)) return;
			seen.add(el);
			if (isOwn(el, isOwnNode)) return;
			const role = roleOf(el);
			let trigger = null;
			try {
				trigger = linkTrigger(el, doc, options);
			} catch (err) { /* a state without a readable trigger is still a state */ }
			candidates.push({ el, kind, role, trigger });
		}
		CANDIDATE_SELECTORS.forEach(selector => {
			eachSafe(safeAll(doc, selector), el => add(el, roleOf(el) === 'menu' ? 'menu' : 'dialog'));
		});
		eachSafe(safeAll(doc, '[popover]'), el => {
			// Where the engine cannot answer :popover-open, the content
			// script's visibility gate decides instead.
			if (safeMatches(el, ':popover-open') === false) return;
			add(el, kindForRole(roleOf(el), 'popover'));
		});
		eachSafe(safeAll(doc, '[role="combobox"][aria-expanded="true"], [aria-haspopup="listbox"][aria-expanded="true"]'), box => {
			const scope = rootOf(box, doc);
			const ids = collapse(`${attr(box, 'aria-controls')} ${attr(box, 'aria-owns')}`).split(' ').filter(Boolean);
			ids.forEach(id => {
				const ref = byId(scope, id) || byId(doc, id);
				if (!ref) return;
				const listbox = roleOf(ref) === 'listbox' ? ref : (typeof ref.querySelector === 'function' ? ref.querySelector('[role="listbox"]') : null);
				if (listbox) add(listbox, 'listbox');
			});
		});
		return candidates;
	}

	function isInsideOpenDetails(el, details) {
		return details && details.hasAttribute && details.hasAttribute('open') && details.contains(el);
	}

	/* Find the in-place states: open details elements and aria-expanded
	   sections (disclosure), selected tabs (tab), forms holding invalid
	   fields (errors), alerts, status and live regions with text (message)
	   and ARIA tooltips (tooltip). Visibility is the caller's to check.
	   Returns [{ el, kind, role, trigger, name, identityName }]: name is the
	   label's name, identityName the name the state id reads (a tab adds its
	   tablist's name). */
	function findInPlaceStates(doc, isOwnNode, options) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return [];
		const seen = new Set();
		const states = [];
		function add(el, kind, extra) {
			if (!el || seen.has(el)) return;
			seen.add(el);
			if (isOwn(el, isOwnNode)) return;
			states.push(Object.assign({ el, kind, role: roleOf(el), trigger: null, name: '', identityName: '' }, extra));
		}
		eachSafe(safeAll(doc, 'details[open]'), details => {
			const trigger = linkTrigger(details, doc, options);
			const name = trigger ? trigger.name : stateName(details, doc);
			add(details, 'disclosure', { trigger, name, identityName: name });
		});
		eachSafe(safeAll(doc, '[aria-expanded="true"][aria-controls]'), button => {
			const popup = attr(button, 'aria-haspopup').toLowerCase();
			if (popup && popup !== 'false') return; // a pop-up is an overlay state
			if (roleOf(button) === 'combobox') return;
			const scope = rootOf(button, doc);
			const region = collapse(attr(button, 'aria-controls')).split(' ').map(id => byId(scope, id) || byId(doc, id)).find(Boolean);
			if (!region) return;
			if (['dialog', 'alertdialog', 'menu', 'listbox'].indexOf(roleOf(region)) !== -1) return;
			if (region.hasAttribute && region.hasAttribute('popover')) return;
			const trigger = triggerFrom(button, doc);
			add(region, 'disclosure', { trigger, name: trigger.name, identityName: trigger.name });
		});
		eachSafe(safeAll(doc, '[role="tab"][aria-selected="true"]'), tab => {
			const scope = rootOf(tab, doc);
			const panel = collapse(attr(tab, 'aria-controls')).split(' ').map(id => byId(scope, id) || byId(doc, id)).find(Boolean);
			const tablist = typeof tab.closest === 'function' ? tab.closest('[role="tablist"]') : null;
			const tabName = controlName(tab, doc);
			const listName = tablist ? stateName(tablist, doc) : '';
			const trigger = triggerFrom(tab, doc);
			add(panel || tab, 'tab', { trigger, name: tabName, identityName: collapse(`${listName} ${tabName}`) });
		});
		const errorHolders = [];
		eachSafe(safeAll(doc, '[aria-invalid="true"]'), field => {
			const holder = (typeof field.closest === 'function' && field.closest('form, [role="form"]')) || doc.body || null;
			if (holder && errorHolders.indexOf(holder) === -1) errorHolders.push(holder);
		});
		eachSafe(errorHolders, holder => {
			const name = holder === doc.body ? '' : stateName(holder, doc);
			add(holder, 'errors', { name, identityName: name });
		});
		// A message region is keyed by the element alone: its text changes
		// with every message it carries.
		const closedDetails = safeAll(doc, 'details:not([open])');
		eachSafe(safeAll(doc, MESSAGE_SELECTOR), (region, position) => {
			if (!collapse(region.textContent)) return;
			if (errorHolders.some(holder => holder !== doc.body && holder.contains(region))) return;
			if (closedDetails.some(details => details.contains(region) && !isInsideOpenDetails(region, details))) return;
			const name = stateName(region, doc);
			add(region, 'message', { name, identityName: '', anchor: elementAnchor(region, position) });
		});
		eachSafe(safeAll(doc, '[role="tooltip"]'), tip => {
			const trigger = linkTrigger(tip, doc, options)
				|| triggerFrom(safeAll(doc, '[aria-describedby]').find(el => idRefMatches(el.getAttribute('aria-describedby'), attr(tip, 'id'))), doc);
			const name = trigger ? trigger.name : '';
			add(tip, 'tooltip', { trigger, name, identityName: name });
		});
		return states;
	}

	/* Closed controls that may open more content: aria-haspopup controls
	   not expanded, aria-expanded="false" controls, unselected tabs, the
	   summary of a closed details element, popovertarget and commandfor
	   invokers. Returns [{ el, kind, name }] in document order, each element
	   once. Visibility is the caller's to check. */
	function findStateHints(doc, isOwnNode) {
		if (!doc || typeof doc.querySelectorAll !== 'function') return [];
		const seen = new Set();
		const hints = [];
		const selector = '[aria-haspopup], [aria-expanded="false"], [role="tab"], details:not([open]) > summary, [popovertarget], [commandfor]';
		eachSafe(safeAll(doc, selector), el => {
			if (seen.has(el)) return;
			seen.add(el);
			if (isOwn(el, isOwnNode)) return;
			const popup = attr(el, 'aria-haspopup').toLowerCase();
			const expanded = attr(el, 'aria-expanded');
			let kind = '';
			if (roleOf(el) === 'tab') {
				if (attr(el, 'aria-selected') === 'true') return;
				kind = 'tab';
			} else if (String(el.tagName).toLowerCase() === 'summary') {
				kind = 'disclosure';
			} else if (attr(el, 'popovertarget')) {
				kind = 'popover';
			} else if (attr(el, 'commandfor')) {
				kind = /modal/.test(attr(el, 'command')) ? 'dialog' : 'popover';
			} else if (popup && popup !== 'false') {
				if (expanded === 'true') return;
				kind = popup === 'listbox' ? 'listbox' : popup === 'dialog' ? 'dialog' : 'menu';
			} else if (expanded === 'false') {
				kind = 'disclosure';
			}
			if (!kind) return;
			hints.push({ el, kind, name: controlName(el, doc) });
		});
		return hints;
	}

	/* Summarise hints for the panel: the true total, a count per kind and a
	   capped sample, so a page with hundreds of controls stays one line. */
	function summariseHints(hints, cap) {
		const list = Array.isArray(hints) ? hints : [];
		const limit = typeof cap === 'number' ? cap : HINT_CAP;
		const byKind = {};
		list.forEach(hint => {
			byKind[hint.kind] = (byKind[hint.kind] || 0) + 1;
		});
		return {
			total: list.length,
			byKind,
			sample: list.slice(0, limit).map(hint => ({ kind: hint.kind, name: String(hint.name || ''), anchor: String(hint.anchor || '') })),
		};
	}

	/* ---- Identity ---- */

	// NFKC, trimmed, internal white space collapsed, lower case.
	function normaliseLabel(text) {
		let value = String(text == null ? '' : text);
		if (typeof value.normalize === 'function') value = value.normalize('NFKC');
		return value.replace(/\s+/g, ' ').trim().toLowerCase();
	}

	// Words whose number says which one it is, never how many there are.
	const STEP_WORDS = 'step|stage|part|page|question|section|chapter|slide';
	const COUNT_WORDS = 'new|unread|items?|messages?|notifications?|alerts?|comments?|replies|reply|results?|matches|match|products?|files?|tasks?|updates?|errors?|warnings?|selected|left|remaining|characters?|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?';

	const TEXT_NUMBER = new RegExp(`(\\b(?:${STEP_WORDS})\\s+)?\\d+`, 'gi');
	// A year names a period, so "2025 results" keeps its number.
	const COUNTED_NUMBER = new RegExp(`(\\b(?:${STEP_WORDS})\\s+)?(?<![\\w.,-])(?!(?:19|20)\\d\\d\\b)\\d[\\d,]*(?=\\s+(?:${COUNT_WORDS})\\b)`, 'g');

	// Every number but the one that names a step: text that ticks or counts
	// reads the same, and question 1 and question 2 do not.
	function maskTextNumbers(text) {
		return String(text || '').replace(TEXT_NUMBER, (match, step) => (step ? match : '#'));
	}

	/* The numbers in a state's name that only count or measure something:
	   prices, times, percentages, the total in "1 of 4", a bracketed or "99+"
	   count, and a number before a counting word. Any other number may be all
	   that tells two states apart, so it stays. */
	function maskCounts(name) {
		return String(name || '')
			.replace(/[£$€]\s?\d[\d,]*(?:\.\d+)?/g, '£#')
			.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, '#')
			.replace(/\d+(?:\.\d+)?\s?%/g, '#%')
			.replace(/(\d\s+of\s+)\d[\d,]*/g, '$1#')
			.replace(/([([]\s*)\d[\d,]*\+?(?=\s*[)\]])/g, '$1#')
			.replace(/\b\d[\d,]*\+/g, '#')
			.replace(COUNTED_NUMBER, (match, step) => (step ? match : '#'));
	}

	/* True for an id or class token that a build tool or framework made up
	   and may change on the next build or render: React's useId tokens,
	   CSS-module and CSS-in-JS hashes, long hex or mixed base36 runs, and
	   any run of three or more digits. Such tokens never form part of a
	   state id. */
	function isGeneratedToken(token) {
		const value = String(token || '');
		if (!value) return true;
		if (/^:[^:]*:$/.test(value) || /^«[^»]*»$/.test(value)) return true;
		if (/\d{3,}/.test(value)) return true;
		if (/^(css|sc|jsx|emotion|svelte|astro)-[A-Za-z0-9_-]{4,}$/.test(value)) return true;
		if (/__[A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*$/.test(value) || /_[A-Za-z0-9]{5,}$/.test(value) && /[0-9]/.test(value.split('_').pop())) return true;
		const runs = value.split(/[-_]/);
		return runs.some(run => run.length >= 6 && /[0-9]/.test(run) && /[a-z]/i.test(run)
			&& (/^[0-9a-f]+$/i.test(run) || run.length >= 8));
	}

	// FNV-1a over a string, hex: a short, stable digest for text anchors.
	function digest(text) {
		let hash = 2166136261;
		const value = String(text || '');
		for (let i = 0; i < value.length; i += 1) {
			hash ^= value.charCodeAt(i);
			hash = Math.imul(hash, 16777619) >>> 0;
		}
		return hash.toString(16).padStart(8, '0');
	}

	/* The container's anchor: its tag with a stable id, else with its first
	   stable class, else a digest of its first 80 characters of text with
	   numbers masked except a step's own, so two unnamed containers with
	   different content are told apart and a changed count inside one is
	   not. */
	function stableAnchor(el, doc) {
		if (!el) return '';
		const tag = String(el.tagName || '').toLowerCase();
		const keyed = keyedAnchor(el, tag);
		if (keyed) return keyed;
		const text = maskTextNumbers(pageText(el, doc)).slice(0, 80);
		return `${tag}~${digest(text)}`;
	}

	// The tag with a stable id, else with its first stable class; '' when
	// the element has neither.
	function keyedAnchor(el, tag) {
		const id = attr(el, 'id');
		if (id && !isGeneratedToken(id)) return `${tag}#${id}`;
		const stableClass = attr(el, 'class').split(/\s+/).find(token => token && !isGeneratedToken(token));
		if (stableClass) return `${tag}.${stableClass}`;
		return '';
	}

	const MESSAGE_SELECTOR = '[role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"], output';

	/* An anchor read from the element alone, never its text: a stable id,
	   else a stable class, else its position among the elements its
	   selector matched. */
	function elementAnchor(el, position) {
		const tag = String(el.tagName || '').toLowerCase();
		return keyedAnchor(el, tag) || `${tag}@${Number(position || 0) + 1}`;
	}

	// The separator, and the sign that escapes it, inside one part of an id.
	function idPart(text) {
		return String(text || '').replace(/[%|]/g, encodeURIComponent);
	}

	/* stateId = kind | name (normalised, counts masked) | anchor, with the
	   ordinal appended only for the second and later element sharing all
	   three, so the first stays stable when a copy opens beside it. A part
	   never contributes a separator of its own, so an ordinal cannot be read
	   as the end of an anchor. */
	function stateIdFor(parts) {
		const p = parts || {};
		const kind = String(p.kind || 'manual');
		const base = `${kind}|${idPart(maskCounts(normaliseLabel(p.name)))}|${idPart(p.anchor)}`;
		return p.ordinal && p.ordinal > 1 ? `${base}|${p.ordinal}` : base;
	}

	function manualStateId(label) {
		return `manual|${normaliseLabel(label)}`;
	}

	function isManualStateId(id) {
		return !id || String(id).indexOf('manual|') === 0;
	}

	// The id of a stored entry or finding, legacy records included.
	function stateIdOf(record) {
		if (!record) return '';
		return String(record.id || record.stateId || '') || manualStateId(record.label || record.stateLabel || '');
	}

	/* User-facing label for a detected state. words(kind, name) supplies the
	   wording from the copy catalogue; without it, the name alone. */
	function stateLabelFor(candidate, doc, words) {
		const kind = candidate && candidate.kind ? candidate.kind : 'dialog';
		let name = candidate && typeof candidate.name === 'string' ? candidate.name : '';
		if (!name && candidate && candidate.el) name = stateName(candidate.el, doc);
		if (typeof words === 'function') return String(words(kind, name) || name);
		return name;
	}

	/* Stable signature for a state across close/reopen of the same UI:
	   kind, the normalised name, and the element's tag with its id or first
	   class token. The class token keeps a '.' prefix (and the id its '#')
	   so tag and token can never blur into a different tag name: 'a' with
	   class 'side' must not collide with a bare <aside>. */
	function stateSignature(candidate, doc) {
		const kind = candidate && candidate.kind ? candidate.kind : 'dialog';
		const el = candidate && candidate.el;
		const name = el ? stateName(el, doc).toLowerCase().trim() : '';
		let anchor = '';
		if (el) {
			anchor = String(el.tagName || '').toLowerCase();
			const id = attr(el, 'id');
			if (id) {
				anchor += `#${id}`;
			} else {
				const firstClass = attr(el, 'class').split(/\s+/)[0] || '';
				if (firstClass) anchor += `.${firstClass}`;
			}
		}
		return `${kind}|${name}|${anchor}`;
	}

	/* Describe a list of candidates (overlay or in-place) as plain records:
	   { el, id, kind, name, signature, trigger: { name, role } | null }.
	   Ordinals are counted over the list in order, so the caller passes
	   every open candidate together. */
	function describeStates(candidates, doc) {
		const counts = new Map();
		const described = [];
		eachSafe(Array.isArray(candidates) ? candidates : [], candidate => {
			const kind = candidate.kind || 'dialog';
			const name = capLength(typeof candidate.name === 'string' && candidate.name ? candidate.name : stateName(candidate.el, doc));
			// A message is identified by its element alone.
			const identityName = kind === 'message' ? '' : capLength(candidate.identityName || name);
			const anchor = candidate.anchor ? String(candidate.anchor) : stableAnchor(candidate.el, doc);
			const signature = stateSignature(Object.assign({}, candidate, { kind }), doc);
			const base = stateIdFor({ kind, name: identityName, anchor });
			const ordinal = (counts.get(base) || 0) + 1;
			counts.set(base, ordinal);
			const trigger = candidate.trigger ? { name: capLength(collapse(candidate.trigger.name)), role: String(candidate.trigger.role || '') } : null;
			described.push({
				el: candidate.el,
				id: stateIdFor({ kind, name: identityName, anchor, ordinal }),
				kind,
				name,
				signature,
				trigger,
			});
		});
		return described;
	}

	/* ---- Dedupe ----
	   Failure text for comparison: the occurrence remediation with white
	   space collapsed and standalone measurements masked. Hex colours, quoted
	   values and numbers inside a name or id are kept, so a different colour
	   pair or a reference to another id is a different failure while a
	   re-measured ratio or size is not. */
	const MEASUREMENT = /(?<![\w.#"'=-])\d+(?:\.\d+)?(?=(?:px|pt|em|rem|%|ms|s)?(?![\w-]))/g;

	function failureText(occurrence) {
		const raw = collapse(occurrence && occurrence.remediation);
		if (!raw) return '';
		return raw.split(/(#[0-9a-fA-F]{3,8}\b)/)
			.map((part, index) => (index % 2 ? part.toLowerCase() : part.replace(MEASUREMENT, '#')))
			.join('');
	}

	// The dedupe key for one element instance. Real findings carry the
	// joined axe target selector as a string (shared/normalise.js); raw
	// target arrays are tolerated so the key never depends on which side
	// joined first.
	function elementKey(element) {
		const target = element && element.target;
		return JSON.stringify(Array.isArray(target) ? target : [String(target == null ? '' : target)]);
	}

	// The steps of an element's target, one a frame: '' where the occurrence
	// carries only the joined selector.
	function elementPath(element) {
		const path = element && Array.isArray(element.targetPath) ? element.targetPath : [];
		return path.length ? JSON.stringify(path.map(String)) : '';
	}

	// The joined selector of an element in a frame can equal a descendant
	// selector on the page itself; the steps tell the two apart.
	function samePath(a, b) {
		return !a || !b || a === b;
	}
	function sameElement(a, b) {
		return elementKey(a) === elementKey(b) && samePath(elementPath(a), elementPath(b));
	}

	// A decision, a note or a screenshot the auditor took on a finding.
	function hasAuditorWork(finding) {
		const resolution = finding && finding.resolution;
		return !!(finding && finding.screenshotRetaken && finding.screenshot)
			|| !!(resolution && (resolution.outcome || String(resolution.note || '').trim()));
	}


	function isReviewStatus(status) {
		return status === 'needsReview' || status === 'needs-review';
	}

	/* Element-level dedupe of a state scan against what already holds its
	   results: the page (unlabelled, sourceless findings) and every scanned
	   state still open around it. holders is [{ holder: 'page' | stateId,
	   findings }]. Rules:
	   - a state violation is removed only when a holder violation has the
	     same rule and target and the same failure text (when both sides
	     carry one);
	   - a state needs-review result is removed when a holder has the same
	     rule and target in any status;
	   - a violation is never removed by a needs-review result;
	   - an element in a frame never matches one outside it, whatever their
	     joined selectors.
	   A finding emptied of instances is dropped; elementCount is
	   recomputed. Nothing is lost silently: alsoOnPage holds one reference
	   per removed instance, { ruleId, findingId, occurrenceId, holder }, and
	   in `shown` the state's own occurrence where the state holding it has
	   other markup for it. A result the auditor has worked on in this state
	   (`own`, the state's findings before the scan) is never removed.
	   Inputs are never mutated. Returns
	   { findings, removedElementCount, removedFindingCount, alsoOnPage }. */
	function dedupeAgainstHolders(stateFindings, holders, own) {
		const worked = (Array.isArray(own) ? own : []).filter(hasAuditorWork);
		const workedOn = (finding, occurrence) => worked.some(held => String(held.ruleId || '') === String(finding.ruleId || '')
			&& ScannerFinding.occurrencesOf(held).some(other => sameElement(other, occurrence)));
		const violationsByKey = new Map();
		const anyByKey = new Map();
		(Array.isArray(holders) ? holders : []).forEach(entry => {
			if (!entry) return;
			const holder = String(entry.holder || 'page');
			(Array.isArray(entry.findings) ? entry.findings : []).forEach(finding => {
				if (!finding) return;
				const ruleId = String(finding.ruleId || '');
				const review = isReviewStatus(finding.status);
				ScannerFinding.occurrencesOf(finding).forEach((occurrence, index) => {
					const key = `${ruleId}\u0001${elementKey(occurrence)}`;
					const ref = {
						ruleId,
						findingId: String(finding.id || ''),
						occurrenceId: ScannerFinding.occurrenceIdFor(String(finding.id || ''), occurrence, index),
						holder,
						failure: failureText(occurrence),
						path: elementPath(occurrence),
						occurrence,
					};
					if (!anyByKey.has(key)) anyByKey.set(key, []);
					anyByKey.get(key).push(ref);
					if (!review) {
						if (!violationsByKey.has(key)) violationsByKey.set(key, []);
						violationsByKey.get(key).push(ref);
					}
				});
			});
		});

		function holderFor(finding, occurrence) {
			const key = `${String(finding.ruleId || '')}\u0001${elementKey(occurrence)}`;
			const path = elementPath(occurrence);
			if (isReviewStatus(finding.status)) return (anyByKey.get(key) || []).find(ref => samePath(ref.path, path)) || null;
			const refs = violationsByKey.get(key);
			if (!refs) return null;
			const failure = failureText(occurrence);
			return refs.find(ref => samePath(ref.path, path) && (!failure || !ref.failure || ref.failure === failure)) || null;
		}

		let removedElementCount = 0;
		let removedFindingCount = 0;
		const alsoOnPage = [];
		const findings = [];
		(Array.isArray(stateFindings) ? stateFindings : []).forEach(finding => {
			if (!finding) return;
			const elements = ScannerFinding.occurrencesOf(finding);
			const kept = [];
			elements.forEach(occurrence => {
				const ref = workedOn(finding, occurrence) ? null : holderFor(finding, occurrence);
				if (!ref) {
					kept.push(occurrence);
					return;
				}
				const shared = { ruleId: ref.ruleId, findingId: ref.findingId, occurrenceId: ref.occurrenceId, holder: ref.holder };
				alsoOnPage.push(ref.holder === 'page' ? shared : refShowing(shared, occurrence, ref.occurrence));
			});
			const removed = elements.length - kept.length;
			if (removed === 0) {
				findings.push(finding);
				return;
			}
			removedElementCount += removed;
			if (kept.length === 0) {
				removedFindingCount += 1;
				return; // every instance is already held elsewhere
			}
			// The kept list replaces the ledger under both of its names, so
			// the removed occurrences cannot survive into an export.
			findings.push(Object.assign({}, finding, { occurrences: kept, elements: kept, elementCount: kept.length }));
		});
		return { findings, removedElementCount, removedFindingCount, alsoOnPage };
	}

	/* Dedupe against the page alone. Base helper/observation findings (a
	   `source` field) and state findings (a `stateLabel`) are not
	   comparison targets. */
	function dedupeAgainstBase(stateFindings, baseFindings) {
		const base = Array.isArray(baseFindings) ? baseFindings : [];
		return dedupeAgainstHolders(stateFindings, [{ holder: 'page', findings: base.filter(f => f && !f.source && !f.stateLabel) }]);
	}

	/* ---- Page-record state entries ---- */

	/* Upsert a state entry on a page record's states list. An entry with an
	   id matches the stored entry with the same id (legacy entries read as
	   manual ids from their label); an entry without one matches by trimmed
	   label. Returns a new array; neither the list nor its entries are
	   mutated. */
	function upsertStateEntry(states, entry) {
		const list = Array.isArray(states) ? states : [];
		const label = String(entry && entry.label || '').trim();
		const id = entry && entry.id ? String(entry.id) : '';
		let replaced = false;
		const next = list.map(existing => {
			if (replaced || !existing) return existing;
			const same = id ? stateIdOf(existing) === id : String(existing.label || '').trim() === label;
			if (same) {
				replaced = true;
				return entry;
			}
			return existing;
		});
		if (!replaced) next.push(entry);
		return next;
	}

	/* Resolve which stored record a scan lands on. Order: match by id; else
	   match by normalised label, only when the incoming or the stored id is
	   manual or missing (a manual rescan of a detected state, or the
	   reverse); else the label is new to this id and, when a different
	   record already holds it, takes a counter: "Dialog open (2)". A manual
	   id is only its label, so it matches a record whose label still reads
	   that way; once that record is renamed, the same words typed again are a
	   new state under an id no record holds. A matched record's own label, id
	   and signature win, so decisions carry over.
	   Returns { match, index, id, label, signature }. */
	function resolveStateRecord(states, incoming) {
		const list = Array.isArray(states) ? states.filter(Boolean) : [];
		const id = String(incoming && incoming.id || '') || manualStateId(incoming && incoming.label);
		const label = String(incoming && incoming.label || '').trim();
		const wanted = normaliseLabel(label);
		let index = list.findIndex(entry => stateIdOf(entry) === id
			&& (!wanted || !isManualStateId(id) || normaliseLabel(entry.label) === wanted));
		if (index === -1) {
			index = list.findIndex(entry => normaliseLabel(entry.label) === wanted
				&& (isManualStateId(id) || isManualStateId(entry.id)));
		}
		if (index !== -1) {
			const match = list[index];
			return { match, index, id: stateIdOf(match), label: String(match.label || label), signature: match.signature || (incoming && incoming.signature) || '' };
		}
		const held = new Set(list.map(entry => normaliseLabel(entry.label)));
		let finalLabel = label;
		for (let n = 2; held.has(normaliseLabel(finalLabel)); n += 1) finalLabel = `${label} (${n})`;
		const heldIds = new Set(list.map(stateIdOf));
		let finalId = id;
		for (let n = 2; isManualStateId(id) && heldIds.has(finalId); n += 1) finalId = `${id}|${n}`;
		return { match: null, index: -1, id: finalId, label: finalLabel, signature: (incoming && incoming.signature) || '' };
	}

	/* ---- Per-tab bookkeeping ----
	   The store lives in chrome.storage.session: open states are ephemeral
	   UI state, not audit data, so it stays JSON-serialisable. Shape:
	   { offers:    { [tabId]: { pageKey, signature, label, kind, detectedAt } },
	     dismissed: { [tabId]: { pageKey, signatures: [signature] } },
	     tabs:      { [tabId]: { pageKey, open: [state], seen: [{ id, label, kind }],
	                             dismissed: [id], hints, presentAtBase: [id],
	                             armedPageKey } } }
	   `offers` and `dismissed` serve a content script that still reports
	   one state at a time (detected / gone events); `tabs` holds the full
	   open set the current content script reports. Tab ids are stored as
	   string object keys. */

	function emptyOfferStore() {
		return { offers: {}, dismissed: {} };
	}

	function without(map, key) {
		const next = {};
		Object.keys(map).forEach(k => {
			if (k !== key) next[k] = map[k];
		});
		return next;
	}

	function tabRecordOf(store, tabId) {
		const tabs = store && store.tabs;
		return (tabs && tabs[String(tabId)]) || null;
	}

	function emptyTabRecord(pageKey) {
		return { pageKey, open: [], seen: [], dismissed: [], hints: null, presentAtBase: [], armedPageKey: '' };
	}

	function withTab(store, key, record) {
		const tabs = Object.assign({}, (store && store.tabs) || {});
		if (record) tabs[key] = record;
		else delete tabs[key];
		return Object.assign({}, store || emptyOfferStore(), { tabs });
	}

	// The open, undismissed, unscanned overlay state opened most recently,
	// skipping what the page scan already covered.
	function tabOffer(record, scannedIds) {
		const scanned = new Set((Array.isArray(scannedIds) ? scannedIds : []).map(String));
		const dismissed = new Set(record.dismissed || []);
		const atBase = new Set(record.presentAtBase || []);
		let best = null;
		(record.open || []).forEach(state => {
			if (!state || !isOverlayKind(state.kind)) return;
			if (state.presentAtArm || atBase.has(state.id) || dismissed.has(state.id) || scanned.has(state.id)) return;
			if (!best || String(state.firstSeenAt || '') >= String(best.firstSeenAt || '')) best = state;
		});
		if (!best) return null;
		return {
			pageKey: record.pageKey,
			signature: best.signature,
			label: best.label,
			kind: best.kind,
			id: best.id,
			trigger: best.trigger || null,
			detectedAt: best.firstSeenAt || null,
		};
	}

	/* The tab's offer, or null. With an open set reported for the tab, the
	   offer is the newest open overlay state that is not dismissed, not
	   scanned (scannedIds) and not already part of the page scan; closing a
	   nested state therefore leaves its parent as the offer. Otherwise the
	   single offer a one-at-a-time content script set. Accepts numeric or
	   string tab ids. */
	function offerFor(store, tabId, scannedIds) {
		const record = tabRecordOf(store, tabId);
		if (record && Array.isArray(record.open)) return tabOffer(record, scannedIds);
		const offers = store && store.offers;
		return (offers && offers[String(tabId)]) || null;
	}

	function sameIds(a, b) {
		if (a.length !== b.length) return false;
		return a.every((value, index) => value === b[index]);
	}

	/* Apply one event to the store. Never mutates its inputs; returns the
	   SAME store object when the event changes nothing, so callers can skip
	   persisting and broadcasting on no-ops. Events:
	   - detected { tabId, pageKey, signature, label, kind, at }: set the
	     tab's single offer (latest wins) unless that signature was
	     dismissed for that page on that tab
	   - gone { tabId, pageKey, signature }: clear the single offer only
	     when it matches that page and signature
	   - open-set { tabId, pageKey, open, hints, at }: replace the tab's
	     open set; a different page key starts a fresh record; every open
	     state is remembered as seen
	   - base-snapshot { tabId, pageKey, ids }: the states open when the
	     page scan ran, which the page scan already covered
	   - armed { tabId, pageKey }: the watcher answers for that page
	   - dismissed { tabId }: dismiss the current offer (both forms)
	   - dismiss-id { tabId, id }: dismiss one open state by id
	   - restore-dismissed { tabId }: forget every dismissal on the tab
	   - consumed { tabId }: clear the single offer (the scan ran)
	   - tab-removed { tabId }: forget the tab entirely
	   - navigated { tabId, pageKey, loading }: clear the single offer;
	     clear dismissed memory only when the tab moved to a different
	     page. The open-set record is dropped on a different page, and on
	     the same page while it loads keeps only what was seen and
	     dismissed; a same-page change without a load keeps it. */
	function applyStateEvent(store, event) {
		const offers = (store && store.offers) || {};
		const dismissed = (store && store.dismissed) || {};
		const key = String(event && event.tabId);
		const legacy = next => Object.assign({}, store || {}, next);
		const record = tabRecordOf(store, key);
		switch (event && event.type) {
			case 'detected': {
				const dismissedRecord = dismissed[key];
				if (dismissedRecord && dismissedRecord.pageKey === event.pageKey
					&& Array.isArray(dismissedRecord.signatures)
					&& dismissedRecord.signatures.indexOf(event.signature) !== -1) {
					return store; // dismissed on this page – never re-offer
				}
				const nextOffers = Object.assign({}, offers);
				nextOffers[key] = {
					pageKey: event.pageKey,
					signature: event.signature,
					label: event.label,
					kind: event.kind,
					detectedAt: event.at || null,
				};
				return legacy({ offers: nextOffers, dismissed });
			}
			case 'gone': {
				const offer = offers[key];
				if (!offer || offer.pageKey !== event.pageKey || offer.signature !== event.signature) return store;
				return legacy({ offers: without(offers, key), dismissed });
			}
			case 'open-set': {
				const base = record && record.pageKey === event.pageKey ? record : emptyTabRecord(event.pageKey);
				const previous = new Map((base.open || []).map(state => [state.id, state]));
				const at = event.at || null;
				const open = (Array.isArray(event.open) ? event.open : []).filter(state => state && state.id).map(state => {
					const before = previous.get(state.id);
					return Object.assign({}, state, { firstSeenAt: before && before.firstSeenAt ? before.firstSeenAt : at });
				});
				let seen = (base.seen || []).slice();
				open.forEach(state => {
					if (state.presentAtArm || isTransientKind(state.kind)) return;
					if (seen.some(entry => entry.id === state.id)) return;
					seen.push({ id: state.id, label: state.label, kind: state.kind });
				});
				if (seen.length > SEEN_CAP) seen = seen.slice(seen.length - SEEN_CAP);
				const hints = event.hints || null;
				const unchanged = base === record
					&& sameIds((record.open || []).map(s => `${s.id}\u0001${s.presentAtArm ? 1 : 0}`), open.map(s => `${s.id}\u0001${s.presentAtArm ? 1 : 0}`))
					&& JSON.stringify(record.hints || null) === JSON.stringify(hints)
					&& sameIds((record.seen || []).map(entry => entry.id), seen.map(entry => entry.id));
				if (unchanged) return store;
				return withTab(store, key, Object.assign({}, base, { open, seen, hints }));
			}
			case 'base-snapshot': {
				const base = record && record.pageKey === event.pageKey ? record : emptyTabRecord(event.pageKey);
				const ids = Array.isArray(event.ids) ? event.ids.map(String) : [];
				if (base === record && sameIds(record.presentAtBase || [], ids)) return store;
				return withTab(store, key, Object.assign({}, base, { presentAtBase: ids }));
			}
			case 'armed': {
				const base = record && record.pageKey === event.pageKey ? record : emptyTabRecord(event.pageKey);
				if (base === record && record.armedPageKey === event.pageKey) return store;
				return withTab(store, key, Object.assign({}, base, { armedPageKey: event.pageKey }));
			}
			case 'dismissed': {
				let next = store;
				if (record && Array.isArray(record.open)) {
					const current = tabOffer(record, event.scannedIds);
					if (current && current.id && (record.dismissed || []).indexOf(current.id) === -1) {
						next = withTab(next, key, Object.assign({}, record, { dismissed: (record.dismissed || []).concat(current.id) }));
					}
				}
				const offer = offers[key];
				if (!offer) return next;
				const nextOffers = without(offers, key);
				if (!offer.signature) return Object.assign({}, next, { offers: nextOffers, dismissed });
				const dismissedRecord = dismissed[key];
				const signatures = (dismissedRecord && dismissedRecord.pageKey === offer.pageKey && Array.isArray(dismissedRecord.signatures))
					? dismissedRecord.signatures.slice()
					: [];
				if (signatures.indexOf(offer.signature) === -1) signatures.push(offer.signature);
				const nextDismissed = Object.assign({}, dismissed);
				nextDismissed[key] = { pageKey: offer.pageKey, signatures };
				return Object.assign({}, next, { offers: nextOffers, dismissed: nextDismissed });
			}
			case 'dismiss-id': {
				if (!record || !event.id || (record.dismissed || []).indexOf(event.id) !== -1) return store;
				return withTab(store, key, Object.assign({}, record, { dismissed: (record.dismissed || []).concat(String(event.id)) }));
			}
			case 'restore-dismissed': {
				const hasTabDismissals = !!(record && (record.dismissed || []).length);
				const hasLegacy = key in dismissed;
				if (!hasTabDismissals && !hasLegacy) return store;
				let next = hasLegacy ? legacy({ offers, dismissed: without(dismissed, key) }) : store;
				if (hasTabDismissals) next = withTab(next, key, Object.assign({}, record, { dismissed: [] }));
				return next;
			}
			case 'consumed': {
				if (!offers[key]) return store;
				return legacy({ offers: without(offers, key), dismissed });
			}
			case 'tab-removed': {
				if (!(key in offers) && !(key in dismissed) && !record) return store;
				const next = legacy({ offers: without(offers, key), dismissed: without(dismissed, key) });
				return record ? withTab(next, key, null) : next;
			}
			case 'navigated': {
				const dismissedRecord = dismissed[key];
				const dropDismissed = !!(dismissedRecord && dismissedRecord.pageKey !== event.pageKey);
				const dropOffer = key in offers;
				let nextRecord = record;
				if (record) {
					if (record.pageKey !== event.pageKey) {
						nextRecord = null;
					} else if (event.loading) {
						const reset = Object.assign(emptyTabRecord(record.pageKey), { seen: record.seen || [], dismissed: record.dismissed || [] });
						nextRecord = JSON.stringify(reset) === JSON.stringify(record) ? record : reset;
					}
				}
				if (!dropOffer && !dropDismissed && nextRecord === record) return store;
				let next = store;
				if (dropOffer || dropDismissed) {
					next = legacy({
						offers: dropOffer ? without(offers, key) : offers,
						dismissed: dropDismissed ? without(dismissed, key) : dismissed,
					});
				}
				if (nextRecord !== record) next = withTab(next, key, nextRecord);
				return next;
			}
			default:
				return store;
		}
	}

	/* The joined view of a tab's states for the panel, read against the
	   page record's scanned entries and the ids of the states open when the
	   page scan ran (openAtScan, kept on the page record):
	   { scanned: [entry], open: [state + { scanned, dismissed, includedInPageScan }],
	     seenUnscanned: [{ id, label, kind }], includedInPageScan: [{ id, label, kind }],
	     dismissedCount, hints, next,
	     counts: { scanned, total, includedInPageScan } }
	   counts.total is scanned plus states seen open on the page and not
	   scanned; a state the page scan covered, a message and a tooltip are
	   never part of it. hints are a separate line and never part of the
	   ratio. A hint whose control a scanned state names as its trigger
	   drops out. next is the open state to scan next (nextStateToScan). */
	function stateOverview(store, tabId, pageKey, scannedStates, openAtScan) {
		const record = tabRecordOf(store, tabId);
		const usable = record && record.pageKey === pageKey ? record : null;
		const scanned = (Array.isArray(scannedStates) ? scannedStates : []).filter(Boolean);
		const scannedIds = new Set(scanned.map(stateIdOf));
		// A state scanned under a typed label covers a seen state of that
		// name. Two detected states may share a label and stay separate.
		const manualLabels = new Set(scanned.filter(entry => isManualStateId(stateIdOf(entry))).map(entry => normaliseLabel(entry.label)));
		const dismissed = new Set(usable ? usable.dismissed || [] : []);
		const atBase = new Set((usable ? usable.presentAtBase || [] : []).concat(Array.isArray(openAtScan) ? openAtScan : []).map(String));
		const open = (usable ? usable.open || [] : []).map(state => Object.assign({}, state, {
			scanned: scannedIds.has(state.id),
			dismissed: dismissed.has(state.id),
			includedInPageScan: !!state.presentAtArm || atBase.has(state.id),
		}));
		const covered = new Set(open.filter(state => state.includedInPageScan).map(state => state.id));
		const seenUnscanned = (usable ? usable.seen || [] : []).filter(entry => !scannedIds.has(entry.id)
			&& !atBase.has(entry.id) && !covered.has(entry.id) && !isTransientKind(entry.kind) && !manualLabels.has(normaliseLabel(entry.label)));
		const known = new Map();
		(usable ? usable.seen || [] : []).forEach(entry => known.set(entry.id, entry));
		open.forEach(state => known.set(state.id, state));
		const includedInPageScan = [];
		atBase.forEach(id => {
			const entry = known.get(id);
			if (!entry || scannedIds.has(id) || isTransientKind(entry.kind)) return;
			includedInPageScan.push({ id, label: entry.label, kind: entry.kind });
		});
		open.forEach(state => {
			if (!state.presentAtArm || atBase.has(state.id) || state.scanned || isTransientKind(state.kind)) return;
			includedInPageScan.push({ id: state.id, label: state.label, kind: state.kind });
		});
		const triggerNames = new Set(scanned.map(entry => entry.trigger && normaliseLabel(entry.trigger.name)).filter(Boolean));
		let hints = usable && usable.hints ? usable.hints : null;
		if (hints && triggerNames.size) {
			const sample = (hints.sample || []).filter(hint => !triggerNames.has(normaliseLabel(hint.name)));
			const dropped = (hints.sample || []).length - sample.length;
			hints = Object.assign({}, hints, { sample, total: Math.max(0, (hints.total || 0) - dropped) });
		}
		const countable = scanned.filter(entry => entry.kind !== 'view');
		return {
			scanned,
			open,
			seenUnscanned,
			includedInPageScan,
			dismissedCount: dismissed.size,
			hints,
			next: nextStateToScan(open, []),
			counts: { scanned: countable.length, total: countable.length + seenUnscanned.length, includedInPageScan: includedInPageScan.length },
		};
	}

	/* The open state to scan next, or null: the newest open overlay first
	   (the latest firstSeenAt, a tie going to the later in the list), then
	   the first error summary, then the first expanded section or selected
	   tab. Skips what excludedIds names, what is already scanned, dismissed
	   or covered by the page scan, and every message and tooltip. */
	function nextStateToScan(open, excludedIds) {
		const excluded = new Set((Array.isArray(excludedIds) ? excludedIds : []).map(String));
		const candidates = (Array.isArray(open) ? open : []).filter(state => state && state.id
			&& !excluded.has(String(state.id)) && !state.presentAtArm && !state.scanned
			&& !state.dismissed && !state.includedInPageScan && !isTransientKind(state.kind));
		let overlay = null;
		candidates.forEach(state => {
			if (!isOverlayKind(state.kind)) return;
			if (!overlay || String(state.firstSeenAt || '') >= String(overlay.firstSeenAt || '')) overlay = state;
		});
		if (overlay) return overlay;
		return candidates.find(state => state.kind === 'errors')
			|| candidates.find(state => state.kind === 'disclosure' || state.kind === 'tab')
			|| null;
	}

	/* ---- Removing a state ---- */

	function refsOf(state) {
		return Array.isArray(state && state.alsoOnPage) ? state.alsoOnPage : [];
	}

	// Distinct findings a state's references point at.
	function sharedFindingTotal(refs) {
		return new Set(refs.map(ref => `${ref.holder}\u0001${ref.findingId}`)).size;
	}

	function withRefs(state, refs) {
		const dropped = refsOf(state).length - refs.length;
		return Object.assign({}, state, {
			alsoOnPage: refs,
			sharedInstanceCount: Math.max(0, Number(state.sharedInstanceCount || 0) - dropped),
			sharedFindingCount: Math.min(Number(state.sharedFindingCount || 0), sharedFindingTotal(refs)),
		});
	}

	function findingInState(finding, id, label) {
		if (!finding || finding.source) return false;
		if (finding.stateId) return String(finding.stateId) === id;
		return !!label && !!finding.stateLabel && normaliseLabel(finding.stateLabel) === label;
	}

	function countsAsViolation(finding) {
		return !isReviewStatus(finding.status) && !finding.advisory;
	}

	function refKey(findingId, occurrenceId) {
		return `${findingId}\u0001${occurrenceId}`;
	}

	/* A finding's record in the state that receives some or all of its
	   occurrences. The screenshot pictures one occurrence, so it goes only
	   with the group that holds that one. */
	function findingFor(finding, state, occurrences, findingId, keepsScreenshot) {
		const moved = Object.assign({}, finding, {
			id: findingId,
			stateId: stateIdOf(state),
			stateLabel: String(state.label || ''),
			occurrences,
			elements: occurrences,
			elementCount: occurrences.length,
		});
		if (state.signature) moved.stateSignature = state.signature;
		else delete moved.stateSignature;
		if (keepsScreenshot) {
			// The picture still shows the state it was taken in.
			if (finding.screenshot && !finding.screenshotStateLabel) moved.screenshotStateLabel = String(finding.stateLabel || '');
			return moved;
		}
		['screenshotStateLabel', 'screenshot', 'screenshotOccurrenceId', 'screenshotView', 'screenshotState', 'screenshotReason', 'screenshotError', 'screenshotRetaken'].forEach(field => { delete moved[field]; });
		moved.screenshotIncludesTags = null;
		return moved;
	}

	/* Remove one state from a page. findings are that page's findings.
	   Each occurrence the removed state held moves to the first remaining
	   state that refers to it, with the finding's decision and note and its
	   state label and id restamped; an occurrence no other state refers to
	   goes with the state, and so does a finding left with none. A finding
	   whose occurrences move to different states becomes one finding a state:
	   the first keeps the finding id, the others take new ones, and every
	   occurrence keeps its own id. References to the removed state are
	   repointed or dropped, the id leaves every openWith list and the counts
	   follow. Inputs are never mutated. Returns { states, findings,
	   replacements: [{ findingId, findings }], movedFindingIds,
	   removedFindingCount }; replacements has one entry for each finding the
	   removed state held, with none in findings where it went. */
	function removeStateFromPage(page, removedId) {
		const id = String(removedId || '');
		const allStates = (Array.isArray(page && page.states) ? page.states : []).filter(Boolean);
		const findingsIn = (Array.isArray(page && page.findings) ? page.findings : []).filter(Boolean);
		const removed = allStates.find(state => stateIdOf(state) === id);
		const label = removed ? normaliseLabel(removed.label) : '';
		const remaining = allStates.filter(state => state !== removed);
		// The states that show each occurrence the removed state held.
		const shownBy = new Map();
		remaining.forEach(state => refsOf(state).forEach(ref => {
			const key = refKey(ref.findingId, ref.occurrenceId);
			if (ref.holder === id && !shownBy.has(key)) shownBy.set(key, { state, shown: ref.shown });
		}));
		const usedIds = new Set(findingsIn.map(finding => String(finding.id || '')));
		const movedTo = new Map();
		const seenIn = new Map();
		const gained = new Map();
		const replacements = [];
		const findings = [];
		findingsIn.forEach(finding => {
			if (!findingInState(finding, id, label)) {
				findings.push(finding);
				return;
			}
			const findingId = String(finding.id || '');
			const groups = new Map();
			ScannerFinding.occurrencesOf(finding).forEach((occurrence, index) => {
				const occurrenceId = ScannerFinding.occurrenceIdFor(findingId, occurrence, index);
				const held = shownBy.get(refKey(findingId, occurrenceId));
				if (!held) return;
				if (!groups.has(held.state)) groups.set(held.state, []);
				groups.get(held.state).push(Object.assign({}, held.shown || occurrence, { id: occurrenceId }));
				seenIn.set(refKey(findingId, occurrenceId), { now: occurrence, given: held.shown || occurrence });
			});
			const pictured = ScannerFinding.representativeOccurrenceFor(finding);
			const parts = [];
			groups.forEach((occurrences, state) => {
				let partId = findingId;
				for (let n = 2; parts.length && usedIds.has(partId); n += 1) partId = `${findingId}-s${n}`;
				usedIds.add(partId);
				const keepsScreenshot = !pictured || occurrences.some(occurrence => occurrence.id === pictured.id && !changedElement(occurrence, pictured.occurrence));
				parts.push(findingFor(finding, state, occurrences, partId, keepsScreenshot));
				occurrences.forEach(occurrence => movedTo.set(refKey(findingId, occurrence.id), { holder: stateIdOf(state), findingId: partId }));
				const counts = gained.get(state) || { violationCount: 0, needsReviewCount: 0 };
				counts[countsAsViolation(finding) ? 'violationCount' : 'needsReviewCount'] += 1;
				gained.set(state, counts);
			});
			replacements.push({ findingId, findings: parts });
			findings.push(...parts);
		});
		const states = remaining.map(state => {
			const stateId = stateIdOf(state);
			let next = state;
			if (refsOf(state).some(ref => ref.holder === id)) {
				const kept = [];
				refsOf(state).forEach(ref => {
					const moved = ref.holder === id ? movedTo.get(refKey(ref.findingId, ref.occurrenceId)) : null;
					if (ref.holder !== id) kept.push(ref);
					else if (moved && moved.holder !== stateId) {
						const { now, given } = seenIn.get(refKey(ref.findingId, ref.occurrenceId));
						kept.push(refShowing(Object.assign({}, ref, moved), now, given));
					}
				});
				next = withRefs(state, kept);
			}
			const counts = gained.get(state);
			if (counts) {
				next = Object.assign({}, next, {
					violationCount: Number(state.violationCount || 0) + counts.violationCount,
					needsReviewCount: Number(state.needsReviewCount || 0) + counts.needsReviewCount,
				});
			}
			if (Array.isArray(next.openWith) && next.openWith.indexOf(id) !== -1) {
				next = Object.assign({}, next, { openWith: next.openWith.filter(other => other !== id) });
			}
			return next;
		});
		return {
			states,
			findings,
			replacements,
			movedFindingIds: replacements.filter(entry => entry.findings.length).map(entry => entry.findingId),
			removedFindingCount: replacements.filter(entry => !entry.findings.length).length,
		};
	}

	// Every occurrence in `findings` by its reference key.
	function occurrencesByRef(findings) {
		const byRef = new Map();
		(Array.isArray(findings) ? findings : []).filter(Boolean).forEach(finding => {
			const findingId = String(finding.id || '');
			ScannerFinding.occurrencesOf(finding).forEach((occurrence, index) => {
				const occurrenceId = ScannerFinding.occurrenceIdFor(findingId, occurrence, index);
				byRef.set(refKey(findingId, occurrenceId), { finding, occurrence, findingId, occurrenceId });
			});
		});
		return byRef;
	}

	// Another element, or the same one with other markup, at one selector.
	function changedElement(a, b) {
		const [was, now] = [a, b].map(occurrence => String(occurrence && occurrence.fingerprint || ''));
		return !!was && !!now && was !== now;
	}

	/* A reference keeps the element its own state was scanned with once the
	   holder's copy has changed, so that state never receives an element it
	   did not show. `was` is what the reference stood for, `now` what the
	   holder has. */
	function refShowing(ref, was, now) {
		const own = ref.shown || was;
		const next = Object.assign({}, ref);
		delete next.shown;
		if (changedElement(own, now)) next.shown = own;
		return next.shown === ref.shown ? Object.assign(next, ref) : next;
	}

	/* Bring the references other records hold up to date after a scan
	   replaced a holder's results. A finding that gained or lost an element
	   has new ids, so a reference follows its element from `previous`, the
	   page's findings before the scan. One whose element its state no longer
	   holds goes; references to the page are kept. findings are the page's
	   findings. A record with nothing to change is returned as it was. */
	function pruneStateReferences(states, findings, previous) {
		const held = occurrencesByRef(findings);
		const before = occurrencesByRef(previous);
		const now = [...held.values()];
		const followed = ref => {
			const key = refKey(ref.findingId, ref.occurrenceId);
			const old = before.get(key);
			const found = held.get(key) || (old && now.find(({ finding, occurrence }) => String(finding.ruleId || '') === String(old.finding.ruleId || '')
				&& normaliseLabel(finding.stateLabel) === normaliseLabel(old.finding.stateLabel)
				&& sameElement(occurrence, old.occurrence)));
			if (found && ref.holder !== 'page' && old && changedElement(ref.shown || old.occurrence, found.occurrence) !== !!ref.shown) {
				return Object.assign(refShowing(ref, old.occurrence, found.occurrence), { findingId: found.findingId, occurrenceId: found.occurrenceId });
			}
			if (held.has(key)) return ref;
			if (found) return Object.assign({}, ref, { findingId: found.findingId, occurrenceId: found.occurrenceId });
			return ref.holder === 'page' ? ref : null;
		};
		return (Array.isArray(states) ? states : []).map(state => {
			const refs = refsOf(state);
			const kept = refs.map(followed).filter(Boolean);
			return kept.length === refs.length && kept.every((ref, index) => ref === refs[index]) ? state : withRefs(state, kept);
		});
	}

	/* The id an exported state scan carries: its stored id, else the
	   manual id its label gives. */
	function exportedStateId(entry) {
		return stateIdOf(entry);
	}

	return {
		STATE_KINDS,
		OVERLAY_KINDS,
		IN_PLACE_KINDS,
		HINT_CAP,
		CANDIDATE_SELECTORS,
		TRANSIENT_KINDS,
		SEEN_CAP,
		isOverlayKind,
		isKnownKind,
		isTransientKind,
		isFieldLike,
		pageText,
		findStateCandidates,
		findInPlaceStates,
		findStateHints,
		summariseHints,
		linkTrigger,
		stateName,
		controlName,
		normaliseLabel,
		isGeneratedToken,
		digest,
		stableAnchor,
		stateIdFor,
		manualStateId,
		isManualStateId,
		stateIdOf,
		describeStates,
		stateLabelFor,
		stateSignature,
		failureText,
		dedupeAgainstHolders,
		dedupeAgainstBase,
		upsertStateEntry,
		resolveStateRecord,
		emptyOfferStore,
		offerFor,
		applyStateEvent,
		stateOverview,
		nextStateToScan,
		removeStateFromPage,
		pruneStateReferences,
		exportedStateId,
	};
}));
