/* Auditpad Workbench — Find.
   One searchable list of the audit's sections, checks and findings, the report's
   export formats, the page's commands, the Tools menu and Settings, the
   search over it by name and by WCAG criterion number, and the dialog that
   shows the results. script.js builds the entries from the live page each
   time Find opens and decides where a chosen entry lands; the matching here
   reads no page, so Node smokes drive it directly. Find is an index only: it
   holds no work.
   UMD: browser global `WorkbenchFind`, module in Node
   (tests/js/smoke_workbench_find.js). Loads after workbench-utils.js,
   whose escaping and icon set it uses. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'));
	} else {
		root.WorkbenchFind = factory(root.WorkbenchUtils);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils) {
	'use strict';

	/* The result groups, in the order Find shows them. With nothing typed
	   Find omits the audit's checks and findings until a query is entered. A check chosen in Guided mode opens in Linear, where its card
	   is. */
	const GROUPS = ['checks', 'findings', 'sections', 'exports', 'commands', 'tools', 'settings'];
	const EMPTY_QUERY_GROUPS = GROUPS.filter(group => group !== 'checks' && group !== 'findings');

	/* The criterion and name rules are the Scanner's Find rules, so a query
	   finds the same things in both products. A query is read as a criterion
	   number when it is one to three dot-separated numbers, with or without
	   a closing dot: "1", "1.4", "1.4.10". */
	function criterionQuery(query) {
		const text = String(query || '').trim().replace(/\.$/, '');
		return /^\d+(?:\.\d+){0,2}$/.test(text) ? text : '';
	}

	/* A criterion number matches a code whole, or as its leading segments:
	   "1.4" finds 1.4.3 and 1.4.10, while "1.4.1" finds 1.4.1 and never
	   1.4.10 or 1.4.11. */
	function criterionMatches(code, query) {
		const c = String(code || '');
		return c === query || c.startsWith(`${query}.`);
	}

	function words(text) {
		return String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
	}

	/* Every typed word starts a word of the entry's name or keywords, in any
	   order and any case, so "back up" finds "Back up now". A
	   criterion-shaped query is matched against the words as typed, so
	   "320" finds a name holding "320 px" but "1.4.1" cannot match through
	   separate digits. */
	function nameMatches(entry, query) {
		const haystack = [entry.name].concat(Array.isArray(entry.keywords) ? entry.keywords : []).join(' ');
		if (criterionQuery(query)) {
			const typed = String(query).trim().toLowerCase();
			return haystack.toLowerCase().split(/\s+/).some(word => word.startsWith(typed));
		}
		const typedWords = words(query);
		if (!typedWords.length) return false;
		const own = words(haystack);
		return typedWords.every(typed => own.some(word => word.startsWith(typed)));
	}

	function matches(entry, query) {
		if (!entry) return false;
		const text = String(query || '').trim();
		if (!text) return true;
		const code = criterionQuery(text);
		if (code && (entry.criteria || []).some(criterion => criterionMatches(criterion, code))) return true;
		return nameMatches(entry, text);
	}

	/* The entries a query finds, grouped in GROUPS order with each group in
	   the index's own order. Groups with no match are left out. */
	function search(entries, query) {
		const text = String(query || '').trim();
		const shown = text ? GROUPS : EMPTY_QUERY_GROUPS;
		const list = Array.isArray(entries) ? entries : [];
		return shown
			.map(group => ({ group, entries: list.filter(entry => entry && entry.group === group && matches(entry, text)) }))
			.filter(result => result.entries.length);
	}

	function findingEntries(findings, placeFor, shortText, copy) {
		return findings.map(finding => {
			const criteria = WorkbenchUtils.findingCriteria(finding);
			const labels = criteria.map(criterion => criterion.wcagText);
			const place = placeFor(finding) || copy.noPage;
			const description = typeof finding.description === 'string' ? finding.description : '';
			return {
				id: `finding:${finding.id}`,
				group: 'findings',
				findingId: finding.id,
				name: shortText(description, 120) || copy.finding,
				keywords: [description, place, ...labels],
				criteria: criteria.map(criterion => criterion.wcag).filter(code => code !== 'custom'),
				detail: [...labels, place].join(' – '),
			};
		});
	}

	/* How many of a section's checks assess the queried criterion. A section
	   carries one list of codes per check. */
	function sectionMatchCount(entry, query) {
		const code = criterionQuery(query);
		const lists = entry && Array.isArray(entry.checkCodes) ? entry.checkCodes : [];
		if (!code) return 0;
		return lists.filter(list => (list || []).some(criterion => criterionMatches(criterion, code))).length;
	}

	/* The parts of `text` a query matched, as runs to mark: each typed word
	   where it starts a word, or the criterion number where it stands whole
	   or as leading segments, so "1.4.1" marks nothing in "1.4.10". */
	function highlight(text, query) {
		const source = String(text || '');
		const code = criterionQuery(query);
		const tokens = code ? [code] : words(query);
		const lower = source.toLowerCase();
		const marked = new Array(source.length).fill(false);
		tokens.forEach(token => {
			let from = 0;
			while (token && from <= lower.length) {
				const at = lower.indexOf(token, from);
				if (at === -1) break;
				const before = at === 0 ? '' : lower[at - 1];
				const after = lower[at + token.length] || '';
				const startsWord = !before || !/[a-z0-9]/.test(before);
				const ends = !code || !/\d/.test(after);
				if (startsWord && ends) for (let i = at; i < at + token.length; i++) marked[i] = true;
				from = at + 1;
			}
		});
		const runs = [];
		for (let i = 0; i < source.length; i++) {
			const last = runs[runs.length - 1];
			if (last && last.mark === marked[i]) last.text += source[i];
			else runs.push({ text: source[i], mark: marked[i] });
		}
		return runs;
	}

	const escapeHtml = WorkbenchUtils.escapeHtml;

	function markedHTML(text, query) {
		return highlight(text, query).map(run => (run.mark ? `<mark>${escapeHtml(run.text)}</mark>` : escapeHtml(run.text))).join('');
	}

	// Each result group's glyph, from the Workbench's one icon set. A check
	// takes the clipboard rather than the tick, which means done or Yes.
	const GROUP_ICONS = {
		checks: 'clipboardCheck',
		findings: 'flag',
		sections: 'list',
		exports: 'fileExport',
		commands: 'keyboard',
		tools: 'menu',
		settings: 'settings',
	};
	const groupIcon = group => (GROUP_ICONS[group] ? WorkbenchUtils.icon(GROUP_ICONS[group]) : '');

	/* The dialog. It is built once, when the page starts, so its count line
	   is a live region before anything is written to it. `options`:
	   copy (WorkbenchCopy.find), shortcut, the key names of Find's key as
	   shown (['Ctrl', 'K']) or none while it is off, entries() for the index at open,
	   detail(entry, query) for an entry's second line, and choose(entry),
	   called once Find has closed. */
	function createDialog(doc, options) {
		const copy = options.copy;
		const dialog = doc.createElement('dialog');
		dialog.className = 'find-dialog';
		dialog.id = 'find-dialog';
		dialog.setAttribute('aria-labelledby', 'find-dialog-title');
		const arrowKey = (glyph, name) => `<kbd><span aria-hidden="true">${glyph}</span><span class="visually-hidden">${escapeHtml(name)}</span></kbd>`;
		dialog.innerHTML = `<h2 class="visually-hidden" id="find-dialog-title">${escapeHtml(copy.dialog)}</h2>
			<div class="find-bar">
				<label class="find-label" for="find-input">${escapeHtml(copy.label)}</label>
				<div class="find-field">
					${WorkbenchUtils.icon('search')}
					<input type="text" id="find-input" class="find-input" role="combobox" aria-expanded="false" aria-controls="find-results" aria-autocomplete="list" autocomplete="off" spellcheck="false">
					<kbd class="find-esc" aria-hidden="true">Esc</kbd>
					<button type="button" class="btn btn-ghost btn-sm find-close">${WorkbenchUtils.icon('cross')}<span>${escapeHtml(copy.close)}</span></button>
				</div>
			</div>
			<p class="find-count" id="find-count" role="status"></p>
			<ul class="find-results" id="find-results" role="listbox" aria-label="${escapeHtml(copy.results)}"></ul>
			<p class="find-keys">
				<span class="find-keys-group">${arrowKey('↑', copy.keys.up)}${arrowKey('↓', copy.keys.down)} ${escapeHtml(copy.keys.move)}</span>
				<span class="find-keys-group"><kbd>Enter</kbd> ${escapeHtml(copy.keys.open)}</span>
				<span class="find-keys-group"><kbd>Esc</kbd> ${escapeHtml(copy.keys.close)}</span>
				<span class="find-keys-group find-keys-shortcut"></span>
			</p>`;
		doc.body.appendChild(dialog);
		const input = dialog.querySelector('#find-input');
		const list = dialog.querySelector('#find-results');
		const count = dialog.querySelector('#find-count');
		let entries = [];
		let shown = [];
		let active = -1;
		let opener = null;
		const shortcutGroup = dialog.querySelector('.find-keys-shortcut');

		// Find's key as Settings › Keyboard sets it; the hint goes while it is off.
		function setShortcut(parts) {
			const keys = Array.isArray(parts) ? parts.filter(Boolean) : [];
			shortcutGroup.hidden = !keys.length;
			shortcutGroup.innerHTML = keys.length ? `${keys.map(part => `<kbd>${escapeHtml(part)}</kbd>`).join('+')} ${escapeHtml(copy.keys.find)}` : '';
		}
		setShortcut(options.shortcut);

		function isOpen() {
			return dialog.open || dialog.hasAttribute('open');
		}

		function setActive(index) {
			active = index;
			list.querySelectorAll('[role="option"]').forEach(option => {
				option.setAttribute('aria-selected', Number(option.dataset.findIndex) === index ? 'true' : 'false');
			});
			const option = index >= 0 ? dialog.querySelector(`#find-option-${index}`) : null;
			if (option) {
				input.setAttribute('aria-activedescendant', option.id);
				if (typeof option.scrollIntoView === 'function') option.scrollIntoView({ block: 'nearest' });
			} else {
				input.removeAttribute('aria-activedescendant');
			}
		}

		function render() {
			const query = input.value;
			const typed = query.trim();
			const groups = search(entries, query);
			shown = [];
			list.innerHTML = groups.map((result, groupIndex) => {
				const rows = result.entries.map(entry => {
					const index = shown.push(entry) - 1;
					const detail = options.detail ? options.detail(entry, query) : entry.detail;
					const tag = (entry.tag || '').trim();
					return `<li role="option" id="find-option-${index}" class="find-option" data-find-index="${index}" aria-selected="false">
						<span class="find-option-icon">${groupIcon(entry.group)}</span>
						<span class="find-option-text"><span class="find-option-name">${markedHTML(entry.name, query)}</span>${detail ? `<span class="find-option-detail">${markedHTML(detail, query)}</span>` : ''}</span>
						${tag ? `<span class="find-option-tag">${markedHTML(tag, query)}</span>` : ''}
					</li>`;
				}).join('');
				return `<li role="presentation" class="find-group">
					<div class="find-group-label" id="find-group-${groupIndex}">${escapeHtml(copy.groups[result.group] || result.group)}</div>
					<ul role="group" class="find-group-list" aria-labelledby="find-group-${groupIndex}">${rows}</ul>
				</li>`;
			}).join('');
			input.setAttribute('aria-expanded', shown.length ? 'true' : 'false');
			setActive(shown.length ? 0 : -1);
			// Nothing typed is the starting state, so the line stays silent.
			if (!typed) count.textContent = '';
			else count.textContent = shown.length ? copy.count(shown.length) : copy.none(typed);
		}

		function open(from) {
			if (isOpen()) {
				input.focus();
				input.select();
				return;
			}
			opener = from || (doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : null);
			entries = options.entries();
			input.value = '';
			count.textContent = '';
			// The list fills before the dialog shows, so opening lays the
			// page out once rather than once for the dialog and again for
			// the list.
			render();
			if (typeof dialog.showModal === 'function') dialog.showModal();
			else dialog.setAttribute('open', '');
			input.focus();
		}

		function close(restoreFocus) {
			if (!isOpen()) return;
			if (typeof dialog.close === 'function' && dialog.open) dialog.close();
			else dialog.removeAttribute('open');
			if (restoreFocus && opener && doc.contains(opener) && typeof opener.focus === 'function') opener.focus();
		}

		function choose(entry) {
			if (!entry) return;
			close(false);
			options.choose(entry, opener);
		}

		input.addEventListener('input', render);
		input.addEventListener('keydown', event => {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				if (!shown.length) return;
				const step = event.key === 'ArrowDown' ? 1 : -1;
				setActive((active + step + shown.length) % shown.length);
			} else if (event.key === 'Enter') {
				event.preventDefault();
				choose(shown[active]);
			}
		});
		// Escape closes Find and nothing behind it: the default is taken so
		// a running tutorial or an open menu does not close as well.
		dialog.addEventListener('keydown', event => {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			close(true);
		});
		dialog.addEventListener('cancel', event => {
			event.preventDefault();
			close(true);
		});
		// A press outside the dialog's box lands on the dialog itself, behind
		// its backdrop, and closes Find.
		dialog.addEventListener('click', event => {
			if (event.target === dialog) close(true);
		});
		dialog.querySelector('.find-close').addEventListener('click', () => close(true));
		// The field keeps focus while a result is pressed, so the active row
		// and the typed query stay as they were.
		list.addEventListener('mousedown', event => {
			if (event.target.closest('[role="option"]')) event.preventDefault();
		});
		list.addEventListener('click', event => {
			const option = event.target.closest('[role="option"]');
			if (option) choose(shown[Number(option.dataset.findIndex)]);
		});

		return { element: dialog, input, open, close, isOpen, render, setShortcut, shown: () => shown.slice(), active: () => active };
	}

	/* The three theme commands. Each one sets the theme preference and
	   leaves focus where Find was opened; the one already in use says so on
	   its second line. */
	const THEMES = ['light', 'dark', 'system'];

	function themeEntries(copy, preference) {
		return THEMES.map(theme => ({
			id: `command:theme-${theme}`,
			group: 'commands',
			home: null,
			name: copy.themes[theme],
			keywords: Array.from((copy.themeKeywords || {})[theme] || []),
			criteria: [],
			detail: theme === preference ? copy.themeInUse : '',
			theme,
		}));
	}

	return {
		GROUPS,
		EMPTY_QUERY_GROUPS,
		themeEntries,
		findingEntries,
		criterionQuery,
		criterionMatches,
		matches,
		search,
		sectionMatchCount,
		highlight,
		createDialog,
	};
}));
