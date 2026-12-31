/* Auditpad picker markup: the shared choice controls, new-tab link text and
   banner text of both products.

   One module, mirrored byte-identically to extension/shared/picker-markup.js,
   so the Workbench and the Scanner draw each kind of choice with the same
   anatomy and the same class names. Each product's stylesheet declares those
   classes alike.

   - The filter picker: a visible label, an optional hint, a search field
     with a placeholder, a live count, and a scrolling list of rows that each
     hold the control, a name and an optional note inside one label.
   - The option card: a choice with a description, the control, its name and
     its note inside one label.
   - The answer option: one answer of an audit answer group, drawn as a
     segment of one row.
   - The new-tab link text: the link's words, the external icon and the words
     a screen reader hears.
   - The banner text: a message's first sentence as its title, the rest as
     the line under it.

   Every label, hint and placeholder comes from the product's copy owner.
   Field ids follow
   `id`: `${id}-filter`, `${id}-label`, `${id}-hint` and `${id}-count`.
*/
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.FettlePicker = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

	function escapeHtml(value) {
		return String(value == null ? '' : value).replace(/[&<>"']/g, char => ENTITIES[char]);
	}

	// A surface adds its own hook classes and attributes, and may slot markup
	// after the filter or after the list, but draws no second anatomy.
	// `labelHTML` and the slots are trusted markup the caller has escaped;
	// `hintClass` is the product's own hint class.
	function pickerHTML({
		id, label = '', labelHTML = '', wrapLabel = null, hint = '', hintClass = 'field-hint', placeholder = '', multi = false,
		listId = '', listLabel = '', listLabelledBy = '', classes = {},
		attrs = '', filterAttrs = '', countAttrs = '', listAttrs = '', afterFilter = '', after = '',
	}) {
		const extra = name => (classes[name] ? ` ${classes[name]}` : '');
		const more = text => (text ? ` ${text}` : '');
		const safeId = escapeHtml(id);
		const hintId = hint ? `${id}-hint` : '';
		const described = [hintId, `${id}-count`].filter(Boolean).join(' ');
		const listName = listLabel
			? `aria-label="${escapeHtml(listLabel)}"`
			: `aria-labelledby="${escapeHtml(listLabelledBy || `${id}-label`)}"`;
		const fieldLabel = `<label class="field-label" for="${safeId}-filter" id="${safeId}-label">${labelHTML || escapeHtml(label)}</label>`;
		return `<div class="picker${extra('picker')}"${more(attrs)}>
			${wrapLabel ? wrapLabel(fieldLabel) : fieldLabel}
			${hint ? `<p class="${escapeHtml(hintClass)}" id="${escapeHtml(hintId)}">${escapeHtml(hint)}</p>` : ''}
			<input type="search" id="${safeId}-filter" class="picker-filter${extra('filter')}" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(placeholder)}" aria-describedby="${escapeHtml(described)}"${more(filterAttrs)}>
			${afterFilter}
			<p class="picker-count${extra('count')}" id="${safeId}-count" aria-live="polite"${more(countAttrs)}></p>
			<div class="picker-list${extra('list')}"${listId ? ` id="${escapeHtml(listId)}"` : ''} role="${multi ? 'group' : 'radiogroup'}" ${listName}${more(listAttrs)}></div>
			${after}
		</div>`;
	}

	// One row of a picker list: the control, then its name and an optional
	// note, all inside the label so the whole row is the target. `nameHTML`
	// is trusted markup the caller has escaped.
	function pickerOptionHTML({
		id, type = 'radio', name = '', value, checked = false, disabled = false,
		inputClass = '', inputAttrs = '', nameHTML, note = '',
	}) {
		return `<label class="picker-option" for="${escapeHtml(id)}">
			<input type="${type === 'checkbox' ? 'checkbox' : 'radio'}" id="${escapeHtml(id)}"${inputClass ? ` class="${escapeHtml(inputClass)}"` : ''}${name ? ` name="${escapeHtml(name)}"` : ''} value="${escapeHtml(value)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}${inputAttrs ? ` ${inputAttrs}` : ''}>
			<span class="picker-option-text">
				<span class="picker-option-name">${nameHTML}</span>
				${note ? `<span class="picker-option-note">${escapeHtml(note)}</span>` : ''}
			</span>
		</label>`;
	}

	// A choice with a description, outside a picker list: the control, then
	// its name and an optional note, all inside the label so the whole card is
	// the target. `nameHTML` and `afterName` are trusted markup the caller has
	// escaped; `afterName` sits between the name and the note. `cardClass`
	// adds the surface's hook classes.
	function optionCardHTML({
		id = '', type = 'radio', name = '', value, checked = false, disabled = false,
		cardClass = '', inputClass = '', inputAttrs = '', nameHTML, afterName = '', note = '',
	}) {
		return `<label class="option-card${cardClass ? ` ${escapeHtml(cardClass)}` : ''}"${id ? ` for="${escapeHtml(id)}"` : ''}>
			<input type="${type === 'checkbox' ? 'checkbox' : 'radio'}"${id ? ` id="${escapeHtml(id)}"` : ''}${inputClass ? ` class="${escapeHtml(inputClass)}"` : ''}${name ? ` name="${escapeHtml(name)}"` : ''} value="${escapeHtml(value)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}${inputAttrs ? ` ${inputAttrs}` : ''}>
			<span class="option-card-text">
				<span class="option-card-name">${nameHTML}</span>
				${afterName}
				${note ? `<span class="option-card-note">${escapeHtml(note)}</span>` : ''}
			</span>
		</label>`;
	}

	// One choice of theme colours: a radio, a small picture of a finding card
	// in those colours and the name. palettes.css colours the picture by
	// `value`; it is hidden from screen readers, which have the name.
	function paletteOptionHTML({ name, value, checked = false, label }) {
		return `<label class="palette-option"><span class="palette-sample" data-palette-sample="${escapeHtml(value)}" aria-hidden="true"><span class="palette-sample-card"><b>Finding</b><span class="palette-sample-words"><i>Pass</i><i>Fail</i><i>Check</i></span><span class="palette-sample-field">Note</span><span class="palette-sample-button">Save</span></span></span><span class="palette-option-name"><input type="radio" name="${escapeHtml(name)}" value="${escapeHtml(value)}"${checked ? ' checked' : ''}><span>${escapeHtml(label)}</span></span></label>`;
	}

	// One answer of an audit answer group: a radio and its short label as one
	// segment. The group around it carries `answer-group`, and
	// `answer-group--compact` where answers sit in a dense list. `labelHTML`
	// is trusted markup the caller has escaped.
	function answerOptionHTML({ name, value, checked = false, disabled = false, inputClass = '', inputAttrs = '', label = '', labelHTML = '' }) {
		return `<label class="answer-option"><input type="radio"${inputClass ? ` class="${escapeHtml(inputClass)}"` : ''} name="${escapeHtml(name)}" value="${escapeHtml(value)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}${inputAttrs ? ` ${inputAttrs}` : ''}><span>${labelHTML || escapeHtml(label)}</span></label>`;
	}

	// The content of a link that opens a new tab. The icon shares a box that
	// never wraps with the end of the last word, so it never starts a line
	// alone; only the end is held, so a long address can still wrap. `words`
	// is for screen readers and `iconHTML` is the product's own trusted icon.
	function newTabTextHTML(text, words, iconHTML) {
		const label = String(text == null ? '' : text).trimEnd();
		const end = (label.match(/\S{1,16}$/u) || [''])[0];
		return `${escapeHtml(label.slice(0, label.length - end.length))}<span class="new-tab-end">${escapeHtml(end)}${iconHTML}</span><span class="visually-hidden"> ${escapeHtml(words)}</span>`;
	}

	// A failure or warning message as a title and a line. The title shows no
	// full stop; it stays in the text so a screen reader pauses there.
	function bannerTextHTML(message) {
		const text = String(message == null ? '' : message).trim();
		const [, title, line] = text.match(/^(.+?[.!?])\s+(?=[\p{Lu}\d“‘"'(])(.+)$/su) || ['', text, ''];
		const stop = /[^.]\.$/.test(title);
		return `<strong class="banner-title">${escapeHtml(stop ? title.slice(0, -1) : title)}${stop ? '<span class="visually-hidden">.</span>' : ''}</strong>${line ? ` <span class="banner-line">${escapeHtml(line)}</span>` : ''}`;
	}

	function infoButtonHTML(id, label) {
		return `<button type="button" class="icon-btn format-note-btn" aria-expanded="false" aria-controls="${escapeHtml(id)}" aria-label="${escapeHtml(label)}"><svg class="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></button>`;
	}

	function infoNoteHTML(id, text) {
		return `<p id="${escapeHtml(id)}" class="format-note" hidden>${escapeHtml(text)}</p>`;
	}

	function bindInfoNotes(doc) {
		doc.addEventListener('click', event => {
			const button = event.target.closest?.('.format-note-btn');
			if (!button || button.getAttribute('aria-disabled') === 'true') return;
			const note = doc.getElementById(button.getAttribute('aria-controls'));
			if (!note) return;
			const open = button.getAttribute('aria-expanded') !== 'true';
			button.setAttribute('aria-expanded', String(open));
			note.hidden = !open;
		});
	}

	return Object.freeze({ newTabTextHTML, bannerTextHTML, pickerHTML, pickerOptionHTML, optionCardHTML, paletteOptionHTML, answerOptionHTML, infoButtonHTML, infoNoteHTML, bindInfoNotes });
}));
