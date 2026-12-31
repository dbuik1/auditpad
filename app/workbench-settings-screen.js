/* Auditpad Workbench – the Audit screen, Display, Keyboard, My setup and
   Help pages of Settings.
   This module holds the pages' wording, draws them and answers their
   controls. `register(host)` adds them to the Settings window; the host
   keeps the settings themselves, stores them and applies them to the audit.

   host = {
     screen: { preset(), settings(), linear(), inGuided(key),
               apply(preset, settings),
               shown() },
     display: { theme(), setTheme(value), reading(), setReading(changes),
                textSizeWorks() },
     keyboard: { ready(), overrides(), key(id), label(chord), save(overrides),
                 mac(), words, shown() },
     setup: { env(), styleName(style), download(name, text), openFile(say) },
     help: { tipsOn(), setTips(on), tutorialLabel() },
   }
   apply, setTheme, setReading, save, setTips and setVersionStyle each return
   whether the browser kept the change.

   UMD: browser global `WorkbenchSettingsScreen`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory({
			WorkbenchUtils: require('./workbench-utils.js'),
			WorkbenchKeyCheck: require('./workbench-key-check.js'),
			WorkbenchSettings: require('./workbench-settings.js'),
			FettlePicker: require('./picker-markup.js'),
		});
	} else {
		root.WorkbenchSettingsScreen = factory(root);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (use) {
	'use strict';

	const { escapeHtml, icon } = use.WorkbenchUtils;

	const COPY = Object.freeze({
		pages: Object.freeze({ screen: 'Audit screen', display: 'Display', keyboard: 'Keyboard', setup: 'My setup', help: 'Help' }),
		fieldPreset: 'Auditpad preset',
		presets: Object.freeze({ barebones: 'Barebones', balanced: 'Balanced', full: 'Full helper' }),
		custom: 'Custom',
		backTo: preset => `Back to ${preset}`,
		groups: Object.freeze([
			Object.freeze({ title: 'On each check', keys: Object.freeze(['screenshot', 'followup', 'pageScope']) }),
			Object.freeze({ title: 'On each finding', keys: Object.freeze(['moduleChooser', 'structuredModules']) }),
			Object.freeze({ title: 'Previews and reminders', keys: Object.freeze(['preview', 'automatedPreview', 'elementHints', 'automatedEvidence']) }),
			Object.freeze({ title: 'Summary and follow-up', keys: Object.freeze(['followupStructured', 'summaryHelper', 'summaryJumps', 'summaryComposer', 'pageSummary', 'coverageView']) }),
		]),
		fields: Object.freeze({
			screenshot: 'Screenshot evidence',
			followup: 'Follow-up actions',
			pageScope: 'Found on which pages',
			moduleChooser: 'Button to add or remove fields',
			structuredModules: 'Component, behaviour and browser notes',
			preview: 'Word report preview',
			automatedPreview: 'Automated report preview',
			elementHints: 'Reminders for tables, forms and other logged elements',
			automatedEvidence: 'Scanner findings beside related checks',
			followupStructured: 'Sort and merge follow-up actions',
			summaryHelper: 'Items to cover in the summary',
			summaryJumps: 'Links from those items to their checks',
			summaryComposer: 'Summary paragraph and word count',
			pageSummary: 'Findings by page',
			coverageView: 'WCAG criterion coverage',
		}),
		fieldHints: Object.freeze({
			followup: 'Off hides new follow-up fields. Written actions stay in the audit and report.',
			followupStructured: 'Group related actions and combine duplicates',
			automatedEvidence: 'Show Scanner findings alongside the manual checks they relate to',
			summaryHelper: 'Show the checks and findings to cover while writing the summary',
			summaryJumps: 'Opening a related check or finding closes the summary editor',
		}),
		theme: 'Theme',
		themes: Object.freeze({ system: 'Same as this device', light: 'Light', dark: 'Dark' }),
		lightColours: 'Light colours',
		darkColours: 'Dark colours',
		colours: Object.freeze({ white: 'White', cream: 'Cream', sage: 'Sage', sky: 'Sky', graphite: 'Graphite', black: 'Black', slate: 'Blue slate', charcoal: 'Warm charcoal' }),
		font: 'Font',
		fonts: Object.freeze({ default: 'Atkinson Hyperlegible Next', device: 'This device’s font', browser: 'The browser’s font' }),
		textSize: 'Text size',
		textSizeUnavailable: 'Text size needs a newer version of this browser. The browser’s own zoom still works.',
		spacing: 'Spacing',
		spacings: Object.freeze({ default: 'Standard', wider: 'Wider', widest: 'Widest' }),
		motion: 'Reduce motion',
		keys: Object.freeze({ find: 'Find', 'summary-cover': 'Mark a summary item covered' }),
		keyPlaceholder: 'A letter, a digit or Enter',
		whatToSave: 'What to save',
		saveSetup: 'Save my setup',
		setupHint: 'Save a setup file to reuse selected settings on another computer or send them to a colleague.',
		savedSetup: name => `${name} saved`,
		setupPartsChanged: 'Your setup parts have changed. Review the list, then save it again.',
		changes: Object.freeze({ add: 'added', remove: 'removed', reword: 'reworded' }),
		withoutKey: 'Without my key',
		fromElsewhere: 'A setup from another computer or a colleague',
		setupFile: 'Setup file',
		openFile: 'Open a file',
		tutorial: 'Tutorial',
		tips: 'Show tips when idle',
		version: 'Auditpad version',
		releaseNotes: 'Release notes',
		newTab: '(opens in a new tab)',
	});

	// Other names a person may search for, never shown.
	const WORDS = Object.freeze({
		preset: 'verbosity level of detail help checklist',
		followup: 'recommendation fix action areas to follow up',
		followupStructured: 'organiser structured',
		theme: 'colour contrast',
		colours: 'palette theme background contrast glare',
		textSize: 'zoom large',
		motion: 'animation',
		keyboard: 'shortcut',
		setupFile: 'import settings file',
		setup: 'export import settings file backup',
	});

	let host = null;
	// One per page drawn, to bring its controls level with what is stored.
	const syncs = new Map();
	function sync() { syncs.forEach(run => run()); }

	const options = (choices, chosen) => choices.map(([value, label]) =>
		`<option value="${escapeHtml(value)}"${String(value) === String(chosen) ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
	const saved = kept => use.WorkbenchSettings.saved(kept);

	/* ---- Audit screen ---- */

	// Whether the switches differ from the preset they started from.
	function isCustom(preset, settings) {
		const defaults = use.WorkbenchUtils.linearWorkspacePresetDefaults(preset);
		const now = use.WorkbenchUtils.linearWorkspaceEffectiveSettings(preset, settings);
		return Object.keys(COPY.fields).some(key => (defaults[key] !== false) !== (now[key] !== false));
	}

	// The person's own switches, kept until the page is left so that trying a
	// preset never costs them.
	let ownSwitches = null;

	function choosePreset(value, now) {
		if (value === 'custom') return ownSwitches || now;
		if (isCustom(now.preset, now.settings)) ownSwitches = { preset: now.preset, settings: { ...now.settings } };
		return { preset: value, settings: {} };
	}

	function presetOptions(now) {
		const custom = isCustom(now.preset, now.settings);
		const choices = Object.entries(COPY.presets);
		return options(custom || ownSwitches ? [['custom', COPY.custom], ...choices] : choices, custom ? 'custom' : now.preset);
	}

	const screenNow = () => host.screen.current();

	function renderScreen() {
		const { settingRow, switchRow, card } = use.WorkbenchSettings;
		const guided = !host.screen.linear();
		const { preset: currentPreset, settings } = screenNow();
		const now = use.WorkbenchUtils.linearWorkspaceEffectiveSettings(currentPreset, settings);
		const preset = settingRow({
			name: COPY.fieldPreset,
			controlId: 'field-preset',
			words: WORDS.preset,
			control: `<button type="button" class="settings-back-to" data-back hidden></button><select id="field-preset">${presetOptions(screenNow())}</select>`,
		});
		return card({ rows: preset }) + COPY.groups.map(group => {
			const rows = group.keys.filter(key => !guided || host.screen.inGuided(key)).map(key => switchRow({
				name: COPY.fields[key],
				hint: COPY.fieldHints[key] || '',
				checked: now[key] !== false,
				words: WORDS[key] || '',
				changed: false,
				attrs: { class: 'linear-workspace-component-toggle', value: key },
			}));
			return rows.length ? card({ title: group.title, rows: rows.join('') }) : '';
		}).join('');
	}

	function syncScreen(body) {
		const now = screenNow();
		const defaults = use.WorkbenchUtils.linearWorkspacePresetDefaults(now.preset);
		const settings = use.WorkbenchUtils.linearWorkspaceEffectiveSettings(now.preset, now.settings);
		body.querySelectorAll('.linear-workspace-component-toggle').forEach(box => {
			box.checked = settings[box.value] !== false;
			box.closest('.settings-row').querySelector('.settings-row-changed').hidden = box.checked === (defaults[box.value] !== false);
		});
		body.querySelector('#field-preset').innerHTML = presetOptions(now);
		const back = body.querySelector('[data-back]');
		back.textContent = COPY.backTo(COPY.presets[now.preset]);
		back.hidden = !isCustom(now.preset, now.settings);
	}

	function bindScreen(body) {
		const apply = next => {
			const kept = host.screen.apply(next.preset, next.settings);
			syncScreen(body);
			saved(kept);
		};
		body.addEventListener('change', event => {
			const control = event.target;
			if (control.id === 'field-preset') {
				apply(choosePreset(control.value, screenNow()));
			} else if (control.matches('.linear-workspace-component-toggle')) {
				const now = screenNow();
				const settings = { ...now.settings };
				const normally = use.WorkbenchUtils.linearWorkspacePresetDefaults(now.preset)[control.value] !== false;
				if (control.checked === normally) delete settings[control.value];
				else settings[control.value] = control.checked;
				apply({ preset: now.preset, settings });
			}
		});
		body.addEventListener('click', event => {
			if (!event.target.closest('[data-back]')) return;
			const now = screenNow();
			apply(choosePreset(now.preset, now));
			// The button hides once nothing is changed, so its menu takes focus.
			body.querySelector('#field-preset').focus();
		});
		syncs.set('screen', () => syncScreen(body));
		syncScreen(body);
	}

	/* ---- Display ---- */

	function renderDisplay() {
		const { settingRow, switchRow, card } = use.WorkbenchSettings;
		const row = (name, id, choices, chosen, more = {}) => settingRow({
			name, controlId: id, ...more,
			control: `<select id="${id}" name="${id}"${more.hint ? ` disabled aria-describedby="${id}-hint"` : ''}>${options(choices, chosen)}</select>`,
		});
		const { ReadingSettings } = use;
		const reading = ReadingSettings ? host.display.reading() : null;
		const colours = (title, name, choices, chosen) => `<fieldset class="settings-row palette-row" data-words="${escapeHtml(WORDS.colours)}"><legend class="settings-row-name">${escapeHtml(title)}</legend><div class="palette-options">${choices.map(value => use.FettlePicker.paletteOptionHTML({ name, value, checked: value === chosen, label: COPY.colours[value] })).join('')}</div></fieldset>`;
		return `<div class="display-settings-overlay">${card({ rows: [
			row(COPY.theme, 'settings-theme', Object.entries(COPY.themes), host.display.theme(), { words: WORDS.theme }),
			reading ? colours(COPY.lightColours, 'settings-light-colours', ReadingSettings.LIGHT_COLOURS, reading.lightColours) : '',
			reading ? colours(COPY.darkColours, 'settings-dark-colours', ReadingSettings.DARK_COLOURS, reading.darkColours) : '',
			reading ? row(COPY.font, 'settings-reading-font', ReadingSettings.FONTS.map(value => [value, COPY.fonts[value]]), reading.font) : '',
			reading ? row(COPY.textSize, 'settings-reading-size', ReadingSettings.TEXT_SIZES.map(size => [size, `${size}%`]), reading.textSize, {
				words: WORDS.textSize, hint: host.display.textSizeWorks() ? '' : COPY.textSizeUnavailable,
			}) : '',
			reading ? row(COPY.spacing, 'settings-reading-spacing', ReadingSettings.SPACINGS.map(value => [value, COPY.spacings[value]]), reading.spacing) : '',
			reading ? switchRow({ name: COPY.motion, checked: reading.motion === 'reduce', words: WORDS.motion, attrs: { name: 'settings-reading-motion' } }) : '',
		].join('') })}</div>`;
	}

	function bindDisplay(body) {
		const field = name => body.querySelector(`[name="${name}"]`);
		field('settings-reading-size')?.closest('.settings-row').querySelector('.field-hint')?.setAttribute('id', 'settings-reading-size-hint');
		const syncDisplay = () => {
			field('settings-theme').value = host.display.theme();
			if (!field('settings-reading-font')) return;
			const reading = host.display.reading();
			field('settings-reading-font').value = reading.font;
			field('settings-reading-size').value = String(reading.textSize);
			field('settings-reading-spacing').value = reading.spacing;
			field('settings-reading-motion').checked = reading.motion === 'reduce';
			body.querySelectorAll('.palette-option input').forEach(input => {
				input.checked = input.value === (input.name === 'settings-light-colours' ? reading.lightColours : reading.darkColours);
			});
		};
		body.addEventListener('change', event => {
			const { name, value, checked } = event.target;
			let kept;
			if (name === 'settings-theme') kept = host.display.setTheme(value);
			else if (name === 'settings-light-colours') kept = host.display.setReading({ lightColours: value });
			else if (name === 'settings-dark-colours') kept = host.display.setReading({ darkColours: value });
			else if (name === 'settings-reading-font') kept = host.display.setReading({ font: value });
			else if (name === 'settings-reading-size') kept = host.display.setReading({ textSize: Number(value) });
			else if (name === 'settings-reading-spacing') kept = host.display.setReading({ spacing: value });
			else if (name === 'settings-reading-motion') kept = host.display.setReading({ motion: checked ? 'reduce' : 'system' });
			if (kept === undefined) return;
			syncDisplay();
			saved(kept);
		});
		syncs.set('display', syncDisplay);
	}

	/* ---- Keyboard ---- */

	// A key is changed with a Shift box and one key field, never a key
	// recorder: a screen reader keeps the keys a recorder would wait for.
	let editing = '';

	const actionName = id => COPY.keys[id] || id;
	const modifier = () => (host.keyboard.mac() ? 'Cmd' : 'Ctrl');

	function chordBuilder(action) {
		const words = host.keyboard.words;
		const current = use.FettleChords.parseChord(host.keyboard.key(action.id) || action.key);
		const id = escapeHtml(action.id);
		return `<fieldset class="keyboard-chord-builder" id="keyboard-chord-${id}">
			<legend>${escapeHtml(words.legend(actionName(action.id)))}</legend>
			<label class="checkbox-label"><input type="checkbox" data-chord-shift${current.shift ? ' checked' : ''}> ${escapeHtml(words.shift)}</label>
			<label class="field-label" for="keyboard-chord-key-${id}">${escapeHtml(words.keyLabel(modifier()))}</label>
			<input type="text" id="keyboard-chord-key-${id}" class="keyboard-chord-key" data-chord-key value="${escapeHtml(current.key)}" maxlength="5" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(COPY.keyPlaceholder)}">
			<p class="field-error" id="keyboard-chord-error-${id}" hidden></p>
			<div class="keyboard-chord-actions">
				<button type="button" class="btn btn-primary btn-sm" data-key-act="save">${escapeHtml(words.save)}</button>
				<button type="button" class="btn btn-secondary btn-sm" data-key-act="cancel">${escapeHtml(words.cancel)}</button>
			</div>
		</fieldset>`;
	}

	function keyRow(action) {
		const words = host.keyboard.words;
		const name = actionName(action.id);
		const chord = host.keyboard.key(action.id);
		const open = editing === action.id;
		const id = escapeHtml(action.id);
		const button = (act, label, spoken, more = '') => `<button type="button" class="btn btn-secondary btn-sm" data-key-act="${act}" aria-label="${escapeHtml(spoken)}"${more}>${escapeHtml(label)}</button>`;
		return `<div class="settings-key" id="keyboard-binding-${id}" data-key-id="${id}" data-words="${escapeHtml(WORDS.keyboard)}">${use.WorkbenchSettings.settingRow({
			name,
			control: [
				chord ? use.WorkbenchSettings.keyCap(host.keyboard.label(chord)) : `<span class="settings-row-value">${escapeHtml(words.off)}</span>`,
				button('change', words.change, words.changeName(name), ` aria-expanded="${open}"${open ? ` aria-controls="keyboard-chord-${id}"` : ''}`),
				use.WorkbenchKeyboard.isDefault(host.keyboard.overrides(), action.id) ? '' : button('restore', words.restore, words.restoreName(name)),
				chord ? button('off', words.turnOff, words.turnOffName(name)) : '',
			].join(''),
		})}${open ? chordBuilder(action) : ''}</div>`;
	}

	const keyRows = () => use.WorkbenchKeyboard.ACTIONS.map(keyRow).join('');

	function renderKeyboard() {
		editing = '';
		return `<div class="keyboard-settings-overlay">${use.WorkbenchSettings.card({ rows: keyRows() })}</div>`;
	}

	function bindKeyboard(body) {
		const words = host.keyboard.words;
		const { WorkbenchKeyboard } = use;
		const rowOf = id => Array.from(body.querySelectorAll('[data-key-id]')).find(row => row.dataset.keyId === id);
		const say = message => { body.querySelector('.settings-card-status').textContent = message; };
		// The rows are drawn again after each change, so focus is put back on
		// the control used, or on Change, which every row has.
		const draw = (id, act) => {
			body.querySelector('.settings-card-rows').innerHTML = keyRows();
			const row = id ? rowOf(id) : null;
			(row?.querySelector(act) || row?.querySelector('[data-key-act="change"]'))?.focus();
		};
		const refusal = check => (words.refused[check.code] || words.refused.unreadable)(
			host.keyboard.label(check.chord), check.detail, check.other ? actionName(check.other) : '', modifier());
		const fail = (id, message) => {
			const field = rowOf(id).querySelector('[data-chord-key]');
			const error = rowOf(id).querySelector('.field-error');
			error.textContent = message;
			error.hidden = false;
			field.classList.add('is-invalid');
			field.setAttribute('aria-invalid', 'true');
			field.setAttribute('aria-describedby', error.id);
			field.focus();
		};
		const keep = (id, chord) => host.keyboard.save(WorkbenchKeyboard.withBinding(host.keyboard.overrides(), id, chord));
		const acts = {
			change(id) {
				editing = editing === id ? '' : id;
				draw(id, editing ? '[data-chord-shift]' : '[data-key-act="change"]');
			},
			cancel(id) {
				editing = '';
				draw(id, '[data-key-act="change"]');
			},
			save(id) {
				const row = rowOf(id);
				const check = WorkbenchKeyboard.validate(id, {
					ctrl: true, shift: row.querySelector('[data-chord-shift]').checked, key: row.querySelector('[data-chord-key]').value,
				}, host.keyboard.overrides());
				if (!check.ok) { fail(id, refusal(check)); return; }
				if (!keep(id, check.chord)) { fail(id, words.notSaved(actionName(id))); return; }
				editing = '';
				draw(id, '[data-key-act="change"]');
				saved(true);
				if (check.browser) say(words.savedOverBrowser(actionName(id), host.keyboard.label(check.chord), check.browser, words.where[id] || ''));
			},
			restore(id) {
				// The default may have gone to the other key meanwhile.
				const action = WorkbenchKeyboard.actionOf(id);
				const check = WorkbenchKeyboard.validate(id, action.key, host.keyboard.overrides());
				if (!check.ok) {
					say(check.code === 'clash' ? words.restoreClash(host.keyboard.label(action.key), actionName(check.other), actionName(id)) : refusal(check));
					return;
				}
				const kept = keep(id, null);
				if (kept) editing = '';
				draw(id, '[data-key-act="change"]');
				saved(kept);
			},
			off(id) {
				const kept = keep(id, '');
				if (kept) editing = '';
				draw(id, kept ? '[data-key-act="restore"]' : '[data-key-act="off"]');
				saved(kept);
			},
		};
		const press = (id, act) => { say(''); acts[act](id); };
		body.addEventListener('click', event => {
			const button = event.target.closest('[data-key-act]');
			if (button) press(button.closest('[data-key-id]').dataset.keyId, button.dataset.keyAct);
		});
		// Enter in the key field saves it, and Escape in the builder closes the
		// builder alone.
		body.addEventListener('keydown', event => {
			const builder = event.target.closest('.keyboard-chord-builder');
			if (!builder) return;
			const act = event.key === 'Escape' ? 'cancel' : event.key === 'Enter' && event.target.matches('[data-chord-key]') ? 'save' : '';
			if (!act) return;
			event.preventDefault();
			event.stopPropagation();
			press(builder.closest('[data-key-id]').dataset.keyId, act);
		});
		body.addEventListener('input', event => {
			const field = event.target;
			if (!field.matches('[data-chord-key]') || field.getAttribute('aria-invalid') !== 'true') return;
			const error = field.closest('.keyboard-chord-builder').querySelector('.field-error');
			error.hidden = true;
			error.textContent = '';
			field.classList.remove('is-invalid');
			field.removeAttribute('aria-invalid');
			field.removeAttribute('aria-describedby');
		});
		syncs.set('keyboard', () => {
			editing = '';
			draw();
		});
	}

	/* ---- My setup ---- */

	function checksValue(pack) {
		const done = (pack.operations || []).reduce((counts, { op }) => ({ ...counts, [op]: (counts[op] || 0) + 1 }), {});
		return Object.keys(COPY.changes).filter(op => done[op]).map(op => `${done[op]} ${COPY.changes[op]}`).join(', ');
	}

	// What each part of the setup holds, in a word or two.
	function partValue(line, setup) {
		const part = setup.parts[line.part];
		if (line.part === 'preferences') {
			if (line.testerNames) return use.WorkbenchSetupFile.COPY.withTesterNames;
			const { preset, settings } = screenNow();
			return isCustom(preset, settings) ? COPY.custom : COPY.presets[preset];
		}
		if (line.part === 'report') return setup.name || (part.wordTemplate && part.wordTemplate.name) || '';
		if (line.part === 'checks') return checksValue(part);
		if (line.part === 'writingStyle') return host.setup.styleName(part);
		return COPY.withoutKey;
	}

	function renderSetup() {
		const { settingRow, steadyButton, card } = use.WorkbenchSettings;
		return `<div class="setup-settings">${card({
			title: COPY.whatToSave,
			rows: `<p class="field-hint">${escapeHtml(COPY.setupHint)}</p><div class="settings-row settings-actions">${steadyButton({ label: COPY.saveSetup, act: 'save-setup', kind: 'primary', attrs: { id: 'save-setup' } })}</div>`,
		})}${card({
			title: COPY.fromElsewhere,
			rows: settingRow({
				name: COPY.setupFile, words: WORDS.setupFile,
				control: `<button type="button" class="btn btn-secondary" id="open-setup-file" data-act="open-file">${escapeHtml(COPY.openFile)}</button>`,
			}),
		})}</div>`;
	}

	let setupTurn = 0;

	// The parts are read each time the page opens, since any of them may have
	// changed since. A part left out before stays left out.
	async function fillSetup(body) {
		if (!body.isConnected) return;
		const turn = setupTurn += 1;
		const [card] = body.querySelectorAll('.settings-card');
		const collected = await use.WorkbenchSetupFile.collect(host.setup.env());
		if (turn !== setupTurn || !body.isConnected) return;
		const status = card.querySelector('.settings-card-status');
		const button = card.querySelector('#save-setup');
		const without = new Set(Array.from(card.querySelectorAll('.is-tick input:not(:checked)'), box => box.value));
		card.querySelectorAll('.is-tick').forEach(row => row.remove());
		const { nothingToSave, cannotSave } = use.WorkbenchSetupFile.COPY;
		status.textContent = collected.ok ? collected.left.map(cannotSave).join(' ') : collected.message;
		card.querySelector('.settings-actions').insertAdjacentHTML('beforebegin', collected.ok ? use.WorkbenchSetupFile.summary(collected).map(line => use.WorkbenchSettings.tickRow({
			name: line.label, value: partValue(line, collected), checked: !without.has(line.part), attrs: { value: line.part },
		})).join('') : '');
		use.WorkbenchSettings.setSteady(button, !card.querySelector('.is-tick input:checked'), collected.ok ? nothingToSave : collected.message);
	}

	async function saveSetup(body) {
		const [card] = body.querySelectorAll('.settings-card');
		const status = card.querySelector('.settings-card-status');
		const chosen = new Set(Array.from(card.querySelectorAll('.is-tick input:checked'), box => box.value));
		if (!chosen.size) return;
		status.textContent = '';
		const collected = await use.WorkbenchSetupFile.collect(host.setup.env());
		if (!collected.ok) { status.textContent = collected.message; return; }
		const parts = Object.fromEntries(Object.entries(collected.parts).filter(([part]) => chosen.has(part)));
		if (Object.keys(parts).length !== chosen.size) {
			await fillSetup(body);
			status.textContent = COPY.setupPartsChanged;
			return;
		}
		const written = await use.WorkbenchKeyCheck.settle(() => use.WorkbenchSetupFile.write({ name: collected.name, parts }, { view: body.ownerDocument.defaultView }));
		if (written.ok) host.setup.download(written.fileName, written.text);
		status.textContent = written.ok ? COPY.savedSetup(written.fileName) : written.message;
	}

	function bindSetup(body) {
		const toSave = body.querySelector('.settings-card');
		body.addEventListener('change', event => {
			if (!event.target.closest('.is-tick')) return;
			toSave.querySelector('.settings-card-status').textContent = '';
			use.WorkbenchSettings.setSteady(toSave.querySelector('#save-setup'), !toSave.querySelector('.is-tick input:checked'), use.WorkbenchSetupFile.COPY.nothingToSave);
		});
		body.addEventListener('click', event => {
			if (event.target.closest('#save-setup')) saveSetup(body);
			else if (event.target.closest('#open-setup-file')) host.setup.openFile(event.target.closest('#open-setup-file'));
		});
	}

	/* ---- Help ---- */

	function renderHelp() {
		const { settingRow, switchRow, card } = use.WorkbenchSettings;
		return card({ rows: settingRow({
			name: COPY.tutorial,
			control: `<button type="button" class="btn btn-plain" data-tutorial-act="start">${escapeHtml(host.help.tutorialLabel())}</button>`,
		}) + switchRow({ name: COPY.tips, checked: host.help.tipsOn(), attrs: { name: 'settings-tips' } }) + settingRow({
			name: COPY.version,
			control: `<span class="settings-row-value">${escapeHtml(use.WorkbenchUtils.WORKBENCH_VERSION)}</span><a href="whats-new/index.html" target="_blank" rel="noopener">${use.FettlePicker.newTabTextHTML(COPY.releaseNotes, COPY.newTab, icon('external'))}</a>`,
		}) });
	}

	function bindHelp(body) {
		body.addEventListener('change', event => {
			if (event.target.name === 'settings-tips') saved(host.help.setTips(event.target.checked));
		});
	}

	/* ---- */

	function register(given) {
		host = given;
		const { register: add } = use.WorkbenchSettings;
		add({ id: 'screen', group: 'you', order: 1, title: COPY.pages.screen, icon: 'listChecks', render: renderScreen, bind: bindScreen, shown: () => host.screen.shown() });
		add({ id: 'display', group: 'you', order: 2, title: COPY.pages.display, icon: 'eye', render: renderDisplay, bind: bindDisplay });
		add({ id: 'keyboard', group: 'you', order: 3, title: COPY.pages.keyboard, icon: 'keyboard', words: WORDS.keyboard, rows: '.settings-key', available: () => host.keyboard.ready(), render: renderKeyboard, bind: bindKeyboard, shown: () => host.keyboard.shown() });
		add({ id: 'setup', group: 'sharing', order: 1, title: COPY.pages.setup, icon: 'download', words: WORDS.setup, needs: ['team-pack'], render: renderSetup, bind: bindSetup, shown: fillSetup });
		add({ id: 'help', group: 'more', order: 1, title: COPY.pages.help, icon: 'info', render: renderHelp, bind: bindHelp });
	}

	return Object.freeze({ COPY, WORDS, register, sync, isCustom, choosePreset });
}));
