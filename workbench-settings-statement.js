/* Auditpad Workbench – the Statement page of Settings.
   What the accessibility statement says when an auditor answers its two
   claims, and how it lists what people can add. Every row writes the content
   profile value the statement reads, and only what differs from Auditpad's own
   layout and wording is kept.

   page(given) gives the page WorkbenchSettings registers; `given` is the
   object workbench-settings-reports.js describes.

   UMD: browser global `WorkbenchSettingsStatement`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'), require('./workbench-copy.js'), require('./workbench-settings.js'), require('./question-bank.js'), require('./statement-html.js'));
	} else {
		root.WorkbenchSettingsStatement = factory(root.WorkbenchUtils, root.WorkbenchCopy, root.WorkbenchSettings, root.AuditQuestionBank, root.FettleStatementHTML);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils, WorkbenchCopy, Settings, Bank, StatementHTML) {
	'use strict';

	const { escapeHtml } = WorkbenchUtils;
	const SHARED = WorkbenchCopy.reportSetup.settings;

	const COPY = Object.freeze({
		title: 'Statement',
		searchWords: 'accessibility statement regulations exemption',
		claims: Object.freeze({
			disproportionateBurden: Object.freeze({
				heading: 'Disproportionate burden',
				none: 'When nothing is claimed',
				some: 'When something is claimed',
				example: 'The cost would outweigh the benefit to disabled people.',
			}),
			outOfScope: Object.freeze({
				heading: 'Content not within scope',
				none: 'When there is none',
				some: 'When there is some',
				example: 'The content below is outside the scope of the accessibility regulations.',
			}),
		}),
		show: 'Show in the statement',
		place: 'Where it goes',
		after: part => `After ${part}`,
	});

	const CLAIMS = Object.freeze({
		disproportionateBurden: 'statementDisproportionateBurden',
		outOfScope: 'statementOutOfScope',
	});
	const USUAL_PLACE = 'nonCompliance';

	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

	// `value` at `path` in a copy of a layout, with undefined taking it out.
	// A group left with nothing in it goes too, down to null for a layout that
	// holds nothing.
	function withLayout(layout, [name, ...rest], value) {
		const next = { ...(isObject(layout) ? layout : {}) };
		const held = rest.length ? withLayout(next[name], rest, value) : value;
		if (held === undefined || held === null) delete next[name];
		else next[name] = held;
		return Object.keys(next).length ? next : null;
	}

	/* ---- The rows ---- */

	const selectRow = ({ id, name, options, value, attrs, locked }) => Settings.settingRow({
		name,
		controlId: id,
		control: `<select id="${id}" ${attrs}${locked ? ' disabled' : ''}>${options.map(([key, label]) => `<option value="${escapeHtml(key)}"${key === value ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`,
	});

	const textRow = ({ id, name, value, example = '', attrs, locked }) => Settings.settingRow({
		name,
		controlId: id,
		control: `<textarea id="${id}" rows="2" ${attrs}${example ? ` placeholder="${escapeHtml(example)}"` : ''}${locked ? ' disabled' : ''}>${escapeHtml(value)}</textarea><p class="field-error" id="${id}-error" hidden>${escapeHtml(SHARED.lineInvalid)}</p>`,
	});

	const card = (title, rows, locked, explain = false) => Settings.card({
		title, rows, head: locked ? WorkbenchUtils.fieldInfo(`<p class="settings-card-lock">${escapeHtml(locked)}</p>`, 'statement-lock-info', explain ? 'locked' : '') : '',
	});

	function claimCard(claim, values, locked, explain) {
		const copy = COPY.claims[claim];
		const layout = values.statementTemplate || {};
		return card(copy.heading, selectRow({
			id: `settings-statement-${claim}-none`, name: copy.none, locked, attrs: `data-none="${claim}"`,
			options: Object.entries(SHARED.options.outline), value: (layout.whenNone || {})[claim] || 'say',
		}) + textRow({
			id: `settings-statement-${claim}-some`, name: copy.some, locked, attrs: `data-claim="${claim}"`,
			value: values[CLAIMS[claim]] || '', example: copy.example,
		}), locked, explain);
	}

	const lineOf = (layout, kind) => {
		const own = ((layout.contentPeopleAdd || {}).wording || {})[kind.id];
		return typeof own === 'string' ? own : kind.line;
	};

	function peopleCard(values, locked) {
		const layout = values.statementTemplate || {};
		const people = layout.contentPeopleAdd || {};
		return card(SHARED.outline.block, Settings.switchRow({
			name: COPY.show, checked: people.show !== false, attrs: { 'data-people-show': true, disabled: !!locked },
		}) + selectRow({
			id: 'settings-statement-people-place', name: COPY.place, locked, attrs: 'data-people-place',
			options: StatementHTML.PEOPLE_CONTENT_PLACES.map(place => [place, COPY.after(SHARED.outline.parts[place])]),
			value: people.after || USUAL_PLACE,
		}) + Bank.contentKinds.map(kind => textRow({
			id: `settings-statement-kind-${kind.id}`, name: WorkbenchCopy.peopleContent.kinds[kind.id], locked,
			attrs: `data-kind="${kind.id}"`, value: lineOf(layout, kind),
		})).join(''), locked);
	}

	function render(given) {
		const values = given.profile();
		const locked = given.locked();
		return Object.keys(CLAIMS).map((claim, index) => claimCard(claim, values, locked, index === 0 && locked && given.packLocked())).join('') + peopleCard(values, locked);
	}

	/* ---- Keeping a change ---- */

	// The value a control changes, as [profile key, change], and the way to
	// show what is kept again.
	function changeOf(control) {
		const { none, claim, kind } = control.dataset;
		const layout = (path, value) => ['statementTemplate', before => withLayout(before, path, value)];
		if (none) return layout(['whenNone', none], control.value === 'say' ? undefined : control.value);
		if (claim) return [CLAIMS[claim], () => control.value.trim() || null];
		if (kind) {
			const text = control.value.trim();
			return layout(['contentPeopleAdd', 'wording', kind], text === Bank.contentKinds.find(entry => entry.id === kind).line ? undefined : text);
		}
		if ('peopleShow' in control.dataset) return layout(['contentPeopleAdd', 'show'], control.checked ? undefined : false);
		if ('peoplePlace' in control.dataset) return layout(['contentPeopleAdd', 'after'], control.value === USUAL_PLACE ? undefined : control.value);
		return null;
	}

	function showKept(control, given) {
		const values = given.profile();
		const layout = values.statementTemplate || {};
		const people = layout.contentPeopleAdd || {};
		const { none, claim, kind } = control.dataset;
		if (none) control.value = (layout.whenNone || {})[none] || 'say';
		else if (claim) control.value = values[CLAIMS[claim]] || '';
		else if (kind) control.value = lineOf(layout, Bank.contentKinds.find(entry => entry.id === kind));
		else if ('peopleShow' in control.dataset) control.checked = people.show !== false;
		else control.value = people.after || USUAL_PLACE;
	}

	// The profile takes plain text, so angle brackets are refused beside the
	// box and what was kept before stays.
	function accepted(control) {
		if (control.tagName !== 'TEXTAREA') return true;
		const bad = /[<>]/.test(control.value);
		const error = control.parentNode.querySelector('.field-error');
		control.classList.toggle('is-invalid', bad);
		error.hidden = !bad;
		if (bad) {
			control.setAttribute('aria-invalid', 'true');
			control.setAttribute('aria-describedby', error.id);
		} else {
			control.removeAttribute('aria-invalid');
			control.removeAttribute('aria-describedby');
		}
		return !bad;
	}

	function bind(body, given) {
		const typed = new Set();
		const save = async control => {
			typed.delete(control);
			const change = changeOf(control);
			if (!change || !accepted(control)) return;
			const kept = await given.saveProfile(...change);
			// Wording the browser refused stays in its box to be copied out or
			// tried again.
			if (!kept && control.tagName !== 'TEXTAREA') showKept(control, given);
			if (kept !== null) Settings.saved(kept);
		};
		body.addEventListener('change', event => { save(event.target); });
		// A window closed from the keyboard goes before the box being typed in
		// reports its change.
		body.addEventListener('input', event => {
			if (event.target.tagName !== 'TEXTAREA') return;
			if (!typed.size) event.target.closest('.settings-dialog')?.addEventListener('modal-closed', () => typed.forEach(save), { once: true });
			typed.add(event.target);
		});
	}

	function page(given) {
		return {
			id: 'statement', group: 'reports', order: 2, title: COPY.title, icon: 'clipboardCheck',
			words: COPY.searchWords,
			render: () => render(given),
			bind: body => bind(body, given),
		};
	}

	return Object.freeze({ COPY, page });
}));
