/* Auditpad Workbench – the Settings window.
   One window for every setting: the list of pages with its search on the
   left, and the page chosen on the right. This module draws the window and
   the parts a page is made of. Each page registers itself, and holds its own
   settings, wording and storage.

   register({ id, group, order, title, icon, words, render, bind, teamOnly })
     id        a short name; links and `open` use it
     group     'you', 'reports', 'sharing' or 'more'
     order     the page's place in its group, lowest first
     title     the page's name on screen
     icon      a name in the ICON_GLYPHS table of workbench-utils.js
     words     words search also accepts for the whole page, never shown
     render(host)      gives the page as markup or as a node
     bind(body, host)  attaches its listeners, once, to the page's body
     teamOnly  true for a page listed only while the host says there is a team
   and, where a page needs them:
     needs           deferred script groups its render reads
     available()     false while the page cannot be offered
     shown(body)     runs each time the page is opened
     mark()          { badge, name } to mark its entry in the list, or null
     rows            the selector of the rows search filters, when the page is
                     not built from settingRow and switchRow

   Search draws every page, so render and bind must not send anything, read a
   folder or ask a question; `shown` is where a page does that. A page is
   drawn once each time the window opens and kept until it closes.

   UMD: browser global `WorkbenchSettings`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'));
	} else {
		root.WorkbenchSettings = factory(root.WorkbenchUtils);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils) {
	'use strict';

	const { escapeHtml, icon } = WorkbenchUtils;

	const COPY = Object.freeze({
		heading: 'Settings',
		listLabel: 'Settings pages',
		close: 'Close Settings',
		back: 'Settings',
		skip: 'Skip to settings on this page',
		search: 'Search settings',
		searchPlaceholder: 'Search',
		found: count => `${count} ${count === 1 ? 'setting matches' : 'settings match'}`,
		noneFound: query => `No settings match “${query}”`,
		saved: 'Saved',
		notSaved: 'This browser would not save the change. Free some space, then try again.',
		changed: 'Changed',
	});

	const GROUPS = Object.freeze([
		{ id: 'you', name: 'You' },
		{ id: 'reports', name: 'Reports' },
		{ id: 'sharing', name: 'Sharing' },
		{ id: 'more', name: '' },
	]);

	// Under this many rem of window the list and the page take turns.
	const NARROW_REM = 40;
	const SAVED_MS = 4000;

	/* ---- The parts of a page ---- */

	function attributes(attrs) {
		return Object.entries(attrs || {}).map(([name, value]) => {
			if (value === false || value === null || value === undefined) return '';
			return value === true ? ` ${name}` : ` ${name}="${escapeHtml(String(value))}"`;
		}).join('');
	}

	// A key as it is printed on a cap: one cap for the whole shortcut. `label`
	// is the shortcut joined with plus signs, as the key's label is.
	function keyCap(label) {
		return `<kbd class="key-cap">${escapeHtml(String(label || '').split('+').join(' '))}</kbd>`;
	}

	// One setting: its name on the left and one control on the right.
	// `controlId` is the control's id, so the name labels it; without one the
	// name takes `nameId` for the control to point at.
	function settingRow({ name, control = '', controlId = '', nameId = '', hint = '', hintId = '', locked = false, info = '', words = '', changed = null }) {
		const label = controlId
			? `<label class="settings-row-name" for="${escapeHtml(controlId)}">${escapeHtml(name)}</label>`
			: `<span class="settings-row-name"${attributes({ id: nameId || null })}>${escapeHtml(name)}</span>`;
		return `<div class="settings-row"${attributes({ 'data-words': words || null })}>
			<div class="settings-row-text">${WorkbenchUtils.fieldInfo(label, `${controlId || hintId}-info`, info)}${hint ? `<p class="field-hint"${attributes({ id: hintId || null })}>${locked ? icon('lock') : ''}${escapeHtml(hint)}</p>` : ''}</div>
			<div class="settings-row-control">${changedHTML(changed)}${control}</div>
		</div>`;
	}

	// `changed` is null for a setting that has no preset to differ from.
	function changedHTML(changed) {
		return changed === null ? '' : `<span class="settings-row-changed"${changed ? '' : ' hidden'}>${escapeHtml(COPY.changed)}</span>`;
	}

	// The whole row is the box's label, so its name and any hint are read with
	// it and a press anywhere on the row turns it.
	function boxRow(kind, { name, checked = false, hint = '', hintId = '', value = '', words = '', changed = null, attrs = {} }) {
		const box = `<input type="checkbox"${kind === 'switch' ? ' role="switch"' : ''}${attributes(attrs)}${checked ? ' checked' : ''}>`;
		const text = `<span class="settings-row-text"><span class="settings-row-name">${escapeHtml(name)}</span>${hint ? `<span class="field-hint"${attributes({ id: hintId || null })}>${escapeHtml(hint)}</span>` : ''}</span>`;
		return `<label class="settings-row is-${kind}"${attributes({ 'data-words': words || null })}>${kind === 'switch'
			? `${text}<span class="settings-row-control">${changedHTML(changed)}${box}</span>`
			: `${box}${text}${value ? `<span class="settings-row-value">${escapeHtml(value)}</span>` : ''}`}</label>`;
	}

	// Turns one thing on or off.
	const switchRow = options => boxRow('switch', options);

	// Chooses one of several things from a list. `value` says what it holds.
	const tickRow = options => boxRow('tick', options);

	// A button that keeps its place and its focus while it has nothing to act
	// on. Pressed then, it does nothing but say `reason` on its card's status
	// line.
	function steadyButton({ label, act = '', off = false, reason = '', kind = 'secondary', attrs = {} }) {
		return `<button type="button" class="btn btn-${escapeHtml(kind)}"${attributes({ 'data-act': act || null, 'data-steady': reason, 'aria-disabled': off ? 'true' : null, ...attrs })}>${escapeHtml(label)}</button>`;
	}

	function setSteady(button, off, reason) {
		if (!button) return;
		if (off) button.setAttribute('aria-disabled', 'true');
		else button.removeAttribute('aria-disabled');
		if (reason !== undefined) button.dataset.steady = reason;
	}

	// Rows under one small heading, with the status line their buttons use.
	// `head` is markup for the right of the heading.
	function card({ title = '', rows = '', head = '', info = '' }) {
		return `<section class="settings-card">
			${title ? `<div class="settings-card-head">${WorkbenchUtils.fieldInfo(`<h4>${escapeHtml(title)}</h4>`, `settings-${info}-info`, info)}${head}</div>` : ''}
			<div class="settings-card-rows">${rows}</div>
			<p class="status-line settings-card-status" role="status"></p>
		</section>`;
	}

	/* ---- The pages ---- */

	const pages = new Map();

	function register(page) {
		const fault = !page || !/^[a-z][a-z-]*$/.test(page.id || '') ? 'id'
			: pages.has(page.id) ? 'id already in use'
			: !GROUPS.some(group => group.id === page.group) ? 'group'
			: !page.title ? 'title'
			: typeof page.render !== 'function' ? 'render' : '';
		if (fault) throw new Error(`Settings page ${(page && page.id) || ''}: ${fault}`);
		icon(page.icon);
		pages.set(page.id, Object.freeze({ order: 0, words: '', needs: [], ...page }));
	}

	// What the page around the window lends it: openModal and closeModal,
	// widthAtMost(rem), pending(groups) and load(groups, run) for deferred
	// scripts, and hasTeam().
	let host = null;
	function start(given) { host = given; }

	const groupPlace = page => GROUPS.findIndex(group => group.id === page.group);

	function listed() {
		return Array.from(pages.values())
			.filter(page => (!page.teamOnly || host.hasTeam()) && (!page.available || page.available()))
			.sort((a, b) => groupPlace(a) - groupPlace(b) || a.order - b.order);
	}

	/* ---- The window ---- */

	// The page last shown while this tab has been open.
	let lastPage = '';
	let win = null;

	const find = selector => win.dialog.querySelector(selector);
	const entryOf = id => find(`[data-settings-tab="${id}"]`);
	const headingOf = id => find(`#settings-heading-${id}`);
	const pending = page => page.needs.length > 0 && host.pending(page.needs);

	function windowHTML() {
		return `<div class="modal sheet settings-window">
			<a class="settings-skip" href="#settings-main">${escapeHtml(COPY.skip)}</a>
			<div class="settings-side">
				<div class="settings-side-head">
					<h2 class="heading-lg" id="settings-window-title">${escapeHtml(COPY.heading)}</h2>
					<button type="button" class="icon-btn modal-close-btn settings-list-close" data-settings-close aria-label="${escapeHtml(COPY.close)}">${icon('cross')}</button>
				</div>
				<div class="settings-search">${icon('search')}<input type="text" id="settings-search" autocomplete="off" spellcheck="false" aria-label="${escapeHtml(COPY.search)}" placeholder="${escapeHtml(COPY.searchPlaceholder)}"></div>
				<div class="settings-page-list"></div>
			</div>
			<div class="settings-main" id="settings-main">
				<div class="settings-main-head">
					<button type="button" class="btn btn-ghost settings-back" data-settings-back>${icon('chevronLeft')}${escapeHtml(COPY.back)}</button>
					<span class="settings-saved" role="status"></span>
					<button type="button" class="icon-btn modal-close-btn settings-close" data-settings-close aria-label="${escapeHtml(COPY.close)}">${icon('cross')}</button>
				</div>
				<div class="settings-scroll">
					<p class="settings-found" id="settings-found" role="status"></p>
					<div class="settings-failure" role="alert"></div>
					<div class="settings-panes"></div>
				</div>
			</div>
		</div>`;
	}

	function entryHTML(page) {
		const mark = page.mark ? page.mark() : null;
		const current = page.id === win.current;
		return `<button type="button" class="settings-page-button" id="settings-tab-${page.id}"${attributes({
			'data-settings-tab': page.id,
			role: win.narrow ? null : 'tab',
			'aria-controls': win.narrow ? null : 'settings-main',
			'aria-selected': win.narrow ? null : String(current && !win.query),
			tabindex: win.narrow || current ? null : '-1',
			'aria-label': mark ? mark.name : null,
		})}>${icon(page.icon)}<span class="settings-page-name">${escapeHtml(page.title)}</span>${mark ? `<span class="status-badge" aria-hidden="true">${escapeHtml(mark.badge)}</span>` : ''}${win.narrow ? icon('chevronRight') : ''}</button>`;
	}

	// Wide, the list is one Tab stop: a tab list whose arrow keys move between
	// the pages. Narrow, it is a screen of plain buttons.
	function drawList() {
		const list = find('.settings-page-list');
		const held = list.contains(win.doc.activeElement) ? win.doc.activeElement.dataset.settingsTab : '';
		list.setAttribute('role', win.narrow ? 'group' : 'tablist');
		list.setAttribute('aria-label', COPY.listLabel);
		if (win.narrow) list.removeAttribute('aria-orientation');
		else list.setAttribute('aria-orientation', 'vertical');
		const offered = listed();
		list.innerHTML = GROUPS.map(group => {
			const own = offered.filter(page => page.group === group.id);
			if (!own.length) return '';
			return `${group.name ? `<p class="settings-group-name"${win.narrow ? '' : ' aria-hidden="true"'}>${escapeHtml(group.name)}</p>` : '<div class="settings-group-gap" aria-hidden="true"></div>'}${own.map(entryHTML).join('')}`;
		}).join('');
		if (held) entryOf(held)?.focus();
		const main = find('.settings-main');
		if (win.narrow) {
			main.removeAttribute('role');
			main.removeAttribute('aria-labelledby');
		} else {
			main.setAttribute('role', 'tabpanel');
			main.setAttribute('aria-labelledby', win.query ? 'settings-found' : `settings-tab-${win.current}`);
		}
	}

	// 'list', 'page' or 'search'. Only a narrow window shows one at a time.
	function setView(view) {
		win.dialog.dataset.view = view;
		win.dialog.setAttribute('aria-labelledby', view === 'page' && win.current === 'ai'
			? 'settings-window-title settings-heading-ai' : 'settings-window-title');
	}

	// Draws a page once; its section is then kept, in the window or out of it.
	function sectionOf(page) {
		const kept = win.sections.get(page.id);
		if (kept) return kept.section;
		const section = win.doc.createElement('div');
		section.className = 'settings-page';
		section.innerHTML = `<h3 class="settings-page-title" id="settings-heading-${page.id}" tabindex="-1">${escapeHtml(page.title)}</h3>`;
		if (pending(page)) return section;
		const body = win.doc.createElement('div');
		body.className = 'settings-page-body';
		body.dataset.settingsPage = page.id;
		const content = page.render(host);
		if (typeof content === 'string') body.innerHTML = content;
		else body.appendChild(content);
		section.appendChild(body);
		win.sections.set(page.id, { section, body });
		if (page.bind) page.bind(body, host);
		return section;
	}

	function drawPage(page) {
		find('.settings-panes').replaceChildren(sectionOf(page));
		const kept = win.sections.get(page.id);
		if (kept && page.shown) page.shown(kept.body, host);
	}

	// `focus` runs once the page is there, and returns true when it has put
	// the focus somewhere.
	function show(id, focus) {
		const offered = listed();
		const page = offered.find(entry => entry.id === id) || offered[0];
		if (!page) return;
		const before = win.current;
		endSearch();
		clearSaved();
		win.current = page.id;
		lastPage = page.id;
		setView('page');
		drawList();
		drawPage(page);
		find('.settings-scroll').scrollTop = 0;
		if (focus) focus();
		if (win.sections.has(page.id)) return;
		const opened = win;
		const held = win.doc.activeElement;
		const waiting = () => win === opened && win.current === page.id && !win.sections.has(page.id);
		host.load(page.needs, () => {
			if (!waiting()) return;
			const still = win.doc.activeElement === held;
			drawPage(page);
			if (focus && still) focus();
		}).then(() => {
			// The scripts did not load, and a message says so: the page before is
			// still whole.
			if (!waiting()) return;
			const back = win.sections.has(before) ? before : (listed().find(entry => !pending(entry)) || {}).id;
			if (back) show(back);
		});
	}

	/* `page` is a page's id; without one, the window opens on the page used
	   last, with focus on the list. Named, the page opens with focus on its
	   heading, or on what `focus(body)` returns. `returnFocus` is the control
	   that takes focus when the window closes, and `onClose` runs then. */
	function open({ page = '', focus = null, returnFocus = null, onClose = null } = {}) {
		const offered = listed();
		const target = offered.find(entry => entry.id === (page || lastPage)) || offered[0];
		if (!target) return;
		// A window that is not open yet waits for its page, so a page that
		// cannot load opens nothing.
		if (!win && pending(target)) {
			host.load(target.needs, () => open({ page, focus, returnFocus, onClose }));
			return;
		}
		if (!win) create(returnFocus);
		if (onClose) win.closers.push(onClose);
		const toPage = () => {
			const body = win.sections.get(target.id)?.body;
			const control = focus && body ? focus(body) : null;
			if (control) control.focus();
			if (!control || !win.dialog.contains(win.doc.activeElement)) headingOf(target.id)?.focus();
		};
		const toList = () => {
			if (win.narrow) setView('list');
			entryOf(target.id)?.focus();
		};
		show(target.id, page ? toPage : toList);
	}

	function create(returnFocus) {
		const doc = host.document;
		const dialog = doc.createElement('dialog');
		dialog.className = 'modal-overlay settings-dialog';
		dialog.dataset.removeOnClose = 'true';
		dialog.setAttribute('role', 'dialog');
		dialog.setAttribute('aria-modal', 'true');
		dialog.setAttribute('aria-labelledby', 'settings-window-title');
		dialog.innerHTML = windowHTML();
		win = { doc, dialog, sections: new Map(), closers: [], current: '', query: '', terms: [], folds: [], narrow: host.widthAtMost(NARROW_REM), savedTimer: 0, loadFailed: false, stop: () => {} };
		dialog.dataset.narrow = String(win.narrow);
		dialog.addEventListener('click', onClick);
		dialog.addEventListener('click', onSteadyPress, true);
		dialog.addEventListener('keydown', onKeydown);
		dialog.addEventListener('input', event => {
			if (event.target.id === 'settings-search') search(event.target.value);
		});
		// Escape is heard as a key first; any other request to close closes the
		// window the same way.
		dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
		dialog.addEventListener('modal-closed', closed);
		watchWidth();
		doc.body.appendChild(dialog);
		host.openModal(dialog, '#settings-search', { returnFocus });
	}

	function close() {
		if (win) host.closeModal(win.dialog, { remove: true });
	}

	function closed() {
		const ended = win;
		win = null;
		ended.stop();
		clearTimeout(ended.savedTimer);
		ended.closers.forEach(run => run());
	}

	// The width is counted in rem, so it changes with the window and with the
	// text size chosen on a page here.
	function watchWidth() {
		const view = win.doc.defaultView;
		const later = () => view.setTimeout(syncWidth, 0);
		view.addEventListener('resize', syncWidth);
		win.dialog.addEventListener('change', later);
		win.stop = () => view.removeEventListener('resize', syncWidth);
	}

	function syncWidth() {
		if (!win) return;
		const narrow = host.widthAtMost(NARROW_REM);
		if (narrow === win.narrow) return;
		const active = win.doc.activeElement;
		const inSide = find('.settings-side').contains(active);
		win.narrow = narrow;
		win.dialog.dataset.narrow = String(narrow);
		if (!win.query) setView(narrow && inSide ? 'list' : 'page');
		drawList();
		// Back and the list's own Close each show at one width only.
		if (!narrow && active?.closest?.('[data-settings-back], .settings-list-close')) entryOf(win.current)?.focus();
	}

	// A page's own button may already have closed the window when its press or
	// key arrives here.
	function onClick(event) {
		if (!win) return;
		const target = event.target;
		if (target === win.dialog || target.closest('[data-settings-close]')) { close(); return; }
		if (target.closest('[data-settings-back]')) { backToList(); return; }
		if (target.closest('.settings-skip')) {
			event.preventDefault();
			(win.query ? find('.settings-panes .settings-page-title') || find('.settings-close') : headingOf(win.current))?.focus();
			return;
		}
		const entry = target.closest('[data-settings-tab]');
		if (!entry) return;
		const id = entry.dataset.settingsTab;
		show(id, () => (win.narrow ? find('[data-settings-back]') : entryOf(id))?.focus());
	}

	function backToList() {
		endSearch();
		setView('list');
		drawList();
		entryOf(win.current)?.focus();
	}

	function onSteadyPress(event) {
		const button = event.target.closest?.('[data-steady][aria-disabled="true"]');
		if (!button) return;
		event.preventDefault();
		event.stopPropagation();
		const status = button.closest('.settings-card')?.querySelector('.settings-card-status');
		if (status) status.textContent = button.dataset.steady;
	}

	function onKeydown(event) {
		if (!win || event.defaultPrevented) return;
		if (event.key === 'Escape' && win.query) {
			event.preventDefault();
			if (win.narrow) backToList();
			else show(win.current);
			find('#settings-search').focus();
			return;
		}
		if (win.narrow || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		const entry = event.target.closest?.('[data-settings-tab]');
		if (!entry) return;
		const entries = Array.from(win.dialog.querySelectorAll('[data-settings-tab]'));
		const at = entries.indexOf(entry);
		const to = { ArrowDown: (at + 1) % entries.length, ArrowUp: (at - 1 + entries.length) % entries.length, Home: 0, End: entries.length - 1 }[event.key];
		if (to === undefined) return;
		event.preventDefault();
		const id = entries[to].dataset.settingsTab;
		show(id, () => entryOf(id)?.focus());
	}

	/* ---- Search ---- */

	const plain = text => String(text || '').toLowerCase().replace(/[‘’]/g, '\'').replace(/\s+/g, ' ').trim();
	const rowName = row => row.querySelector('.settings-row-name')?.textContent || row.textContent;

	// The rows of a page that match, or every row where only the page's own
	// name or words do.
	function matchingRows(page, body, terms) {
		const selector = page.rows || '.settings-row';
		const rows = Array.from(body.querySelectorAll(selector)).filter(row => !row.parentElement.closest(selector) && !row.closest('[hidden]'));
		const has = text => { const held = plain(text); return terms.every(term => held.includes(term)); };
		const found = rows.filter(row => {
			const heading = row.closest('.settings-card')?.querySelector('.settings-card-head h4');
			return has([rowName(row), row.dataset.words, heading?.textContent].join(' '));
		});
		return found.length || !has(`${page.title} ${page.words}`) ? found : rows;
	}

	// Hides whatever is neither a match, nor in one, nor around one. The
	// heading of a block that holds a match stays, and so do a page's actions,
	// which are how a change to the match is kept.
	function filter(node, found) {
		Array.from(node.children).forEach(child => {
			if (found.includes(child)) {
				if (child.matches('details:not([open])') && !win.terms.every(term => plain(child.querySelector('summary')?.textContent).includes(term))) unfold(child);
				return;
			}
			if (found.some(row => child.contains(row))) {
				if (child.matches('details:not([open])')) unfold(child);
				filter(child, found);
			} else if (!child.matches('h4, h5, legend, summary, .settings-card-head, .modal-actions')) {
				child.classList.add('is-search-hidden');
			}
		});
	}

	function unfold(details) {
		details.open = true;
		win.folds.push(details);
	}

	function unfilter() {
		win.sections.forEach(({ section }) => section.querySelectorAll('.is-search-hidden').forEach(node => node.classList.remove('is-search-hidden')));
		win.folds.splice(0).forEach(details => { details.open = false; });
	}

	function endSearch() {
		win.query = '';
		win.terms = [];
		unfilter();
		find('#settings-search').value = '';
		find('.settings-found').textContent = '';
	}

	function search(typed) {
		const query = typed.trim();
		if (!query) {
			if (win.narrow) {
				endSearch();
				setView('list');
				drawList();
			} else if (win.query) show(win.current);
			return;
		}
		const offered = listed();
		const missing = offered.filter(pending);
		if (missing.length && !win.loadFailed) {
			const opened = win;
			host.load([...new Set(missing.flatMap(page => page.needs))], () => {}).then(() => {
				if (win !== opened) return;
				win.loadFailed = offered.some(pending);
				const now = find('#settings-search').value;
				if (now.trim()) search(now);
			});
			return;
		}
		clearSaved();
		unfilter();
		win.query = query;
		win.terms = plain(query).split(' ');
		let count = 0;
		const shown = offered.filter(page => !pending(page)).map(page => {
			const section = sectionOf(page);
			const { body } = win.sections.get(page.id);
			const found = matchingRows(page, body, win.terms);
			if (!found.length) return null;
			count += found.length;
			filter(body, found);
			return section;
		}).filter(Boolean);
		setView('search');
		drawList();
		find('.settings-panes').replaceChildren(...shown);
		find('.settings-scroll').scrollTop = 0;
		find('.settings-found').textContent = count ? COPY.found(count) : COPY.noneFound(query);
	}

	/* ---- What a page calls ---- */

	function clearSaved() {
		clearTimeout(win.savedTimer);
		win.savedTimer = 0;
		find('.settings-saved').replaceChildren();
		find('.settings-failure').replaceChildren();
	}

	// Says beside the page's name that a change was kept, or above the page
	// that the browser refused it. While Saved still shows it is not drawn
	// again, so changes made together are read out once.
	function saved(kept = true) {
		if (!win) return;
		if (!kept) {
			clearSaved();
			find('.settings-failure').innerHTML = `<div class="banner is-fail">${icon('fail')}<div class="banner-body"><p>${escapeHtml(COPY.notSaved)}</p></div></div>`;
			return;
		}
		find('.settings-failure').replaceChildren();
		clearTimeout(win.savedTimer);
		const mark = find('.settings-saved');
		if (!mark.firstChild) mark.innerHTML = `${icon('check')}<span>${escapeHtml(COPY.saved)}</span>`;
		win.savedTimer = setTimeout(() => mark.replaceChildren(), SAVED_MS);
	}

	// Draws the list again, after a page's mark or its place there changed.
	function refreshList() {
		if (win) drawList();
	}

	return Object.freeze({
		COPY,
		register,
		start,
		pages: listed,
		open,
		close,
		isOpen: () => win !== null,
		refreshList,
		saved,
		keyCap,
		settingRow,
		switchRow,
		tickRow,
		steadyButton,
		setSteady,
		card,
	});
}));
