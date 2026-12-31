/* Auditpad Workbench – the AI help page of Settings.
   This module holds the page's wording and draws it from a view: plain
   facts about the settings in force, gathered by script.js, which also
   stores every change and talks to the AI service. Nothing here reads a
   key; a view says only whether one is held.

   render(view)      the page's markup
   refresh(root, view)
                     brings a drawn page up to date after a stored change
   setAdvanced(body, on)
                     shows or hides each feature's model, prompt and what is
                     sent. They stay in the page either way, so a change
                     made there is never lost to the switch.

   view = {
     advanced, notice, connected, status, fields: { baseUrl }, fixed,
     keyHeld, local, remember, retention, retentionShown,
     serviceClass, serviceOrigin, classes: [[value, label]],
     modelFields, modelsStatus, removable, usage,
     writing: { mode, styleName, styleNote, styleStored, styleChoice,
                allOn, anyOn, limited, noneOffered, features },
     checks: { pixels, features },
     coach: { on, grounding, groundings, feature },
     feedback: { on } or null,
   }
   feature = { id, label, on, notOffered, auto, options, sent, notes, model,
               prompts: [{ key, name, text, state, fettle, organisation }] }
     auto and options are [{ id, label, on }]. `organisation` is null where
     no organisation prompt exists, else whether it is the one in use.
   notice, modelFields.text, modelFields.images, model and after are markup.

   UMD: browser global `WorkbenchSettingsAi`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'), require('./workbench-settings.js'), require('./workbench-copy.js'));
	} else {
		root.WorkbenchSettingsAi = factory(root.WorkbenchUtils, root.WorkbenchSettings, root.WorkbenchCopy);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils, WorkbenchSettings, WorkbenchCopy) {
	'use strict';

	const { escapeHtml } = WorkbenchUtils;
	const { settingRow, switchRow, steadyButton, card } = WorkbenchSettings;

	const COPY = Object.freeze({
		title: 'AI help',
		advanced: 'Advanced',
		info: Object.freeze({
			title: 'What AI help adds',
			points: Object.freeze([
				'First drafts of findings, follow-up actions and the report summary',
				'Proofreading in your own writing style',
				'A second look for answers that disagree with your findings',
			]),
			needs: 'You need an account with an AI service, or a model on your own computer.',
		}),
		using: host => `Using ${host}`,
		usingFrom: (host, name) => `Using ${host}, set by ${name}`,
		usingPack: (host, name) => `Using ${host}, set by the signed Auditpad pack ${name}.`,
		usingSupplied: (host, name) => `Using ${host}, set by the supplied file ${name}.`,
		importedFile: 'an imported settings file',
		keyForOrganisation: host => `Your organisation set the AI service. Enter your key for ${host}, then select Save connection.`,
		keyForAnother: host => `The key saved before is for another service. Enter your key for ${host}, then select Save connection.`,
		connection: 'Connection',
		connectionOptions: 'Key storage and model settings',
		keyRisk: 'Anyone using this browser profile can read a key remembered on this device.',
		service: 'AI service',
		chooseService: 'Choose a service',
		chooseServiceError: 'Choose an AI service or select Other to enter an address.',
		otherService: 'Other',
		address: 'Service address',
		setByOrganisation: 'Set by your organisation',
		setByPack: 'Set by your Auditpad pack',
		key: 'Your key',
		keyHeld: 'Key saved',
		noKeyNeeded: 'No key needed',
		remember: 'Remember my key on this device',
		rememberHint: 'Anyone who can use this browser profile can read it',
		textModel: 'Text model',
		addressExample: WorkbenchCopy.ai.baseUrlHint,
		imageModel: 'Model for images',
		sameAsText: 'Same as the text model',
		sameAsImages: 'Same as the model for images',
		runs: 'Where the model runs',
		notChosen: 'Not chosen',
		retention: 'Ask the service not to store or train on what is sent',
		save: 'Save connection',
		test: 'Test connection',
		remove: 'Remove AI settings',
		nothingToRemove: 'There are no AI settings to remove.',
		removed: 'AI settings removed.',
		promptsKept: 'Your prompts are kept.',
		undo: 'Undo',
		restored: 'AI settings are back.',
		undoChanged: 'AI settings have changed since you removed them. Undo would replace those changes.',
		connectionSaved: 'Connection saved.',
		chooseHelp: 'Next, choose what it may do under Writing help.',
		stillNeeds: fields => `Next, enter ${WorkbenchUtils.joinWords(fields)}.`,
		needed: Object.freeze({ baseUrl: 'a service address', model: 'a text model', apiKey: 'your key' }),
		keyDropped: host => `The key for the old address is removed. Next, enter your key for ${host}.`,
		invalidAddress: 'Enter a full HTTPS service address, or an HTTP address on this device, without a login, query or fragment.',
		insecureAddress: 'Use an HTTPS address for a service on another device.',
		enterField: Object.freeze({ baseUrl: 'Enter the service address.', apiKey: 'Enter your key for this service.', model: 'Enter or choose a text model.' }),
		saveBeforeTest: 'Save connection before testing these changes.',
		writing: 'Writing help',
		allOn: 'Turn on all',
		allOff: 'Turn off all',
		allOnName: 'Turn on all writing help',
		allOffName: 'Turn off all writing help',
		allOnScope: 'This turns on the writing help below. What it may do still applies. Automatic drafting, page checks and the Testing coach are separate.',
		allOnLimited: 'This turns on the writing help your organisation offers. What it may do still applies. Automatic drafting, page checks and the Testing coach are separate.',
		allOnDone: 'All writing help is on.',
		allOffDone: 'All writing help is off.',
		needsConnection: 'Next, fill in Connection above.',
		mode: 'What it may do',
		modes: Object.freeze({ 'house-style': 'Draft and rewrite', proofread: 'Proofread only' }),
		style: 'Writing style',
		neutral: 'Neutral',
		openStyle: 'Open a writing style',
		removeStyle: 'Remove',
		removeStyleName: 'Remove your writing style',
		styleChoice: 'Writing style to use',
		styleChoices: Object.freeze({ organisation: 'Your organisation’s', own: 'Your own' }),
		styleOpened: name => `${name} is now in use.`,
		styleRemoved: 'Writing style removed.',
		styleInvalid: 'Your writing style can no longer be used. Open a corrected file, or remove it.',
		featureLabels: Object.freeze({ 'summary-draft': 'Draft the report summary' }),
		notOffered: 'Not offered by your organisation',
		picturesNeeded: 'To use it, turn on Allow pictures of pages to be sent, under Page checks.',
		more: 'Model, prompt and what is sent',
		moreName: name => `Model, prompt and what is sent: ${name}`,
		model: 'Model',
		sent: 'Sent to the service:',
		prompt: 'Prompt',
		promptFor: name => `Prompt, ${name}`,
		savePrompt: 'Save my prompt',
		useFettle: 'Use Auditpad’s prompt',
		useOrganisation: 'Use my organisation’s prompt',
		fettleInUse: 'Auditpad’s prompt is already in use.',
		organisationInUse: 'Your organisation’s prompt is already in use.',
		promptSaved: 'Your prompt is saved.',
		promptFettle: 'Auditpad’s prompt is in use.',
		promptOrganisation: 'Your organisation’s prompt is in use.',
		promptRefused: reasons => `Your prompt is not saved: ${reasons.join('; ')}. Change it, then save again.`,
		checks: 'Page checks',
		pictures: 'Allow pictures of pages to be sent',
		picturesHint: 'Lets page checks send still pictures from an audit recording to your AI service.',
		coach: 'Testing coach (experimental)',
		coachSwitch: 'Offer short notes on tricky checks',
		coachHint: 'You get verification notes when you ask for them. Your answers stay as they are.',
		grounding: 'Where the notes come from',
		groundings: Object.freeze({
			'wcag-sources': 'WCAG 2.2 and its Understanding documents, with quotes and links',
			curated: 'Auditpad’s curated WCAG exceptions, with citations',
			model: 'What the model knows, not checked against WCAG',
		}),
		feedback: 'Feedback',
		capture: 'Keep my ratings, with the text that was sent, in this browser',
		exportFeedback: 'Export feedback',
		deleteFeedback: 'Delete feedback',
		noFeedback: 'There is no feedback in this browser.',
		feedbackCount: count => (count ? `${count} rating${count === 1 ? '' : 's'}` : ''),
		feedbackDeleted: count => `${count} rating${count === 1 ? '' : 's'} deleted.`,
	});

	// Other names a person may search for, never shown.
	const WORDS = Object.freeze({
		page: 'artificial intelligence llm',
		address: 'ai url',
		key: 'api key',
		retention: 'privacy',
		style: 'tone spelling',
		pictures: 'images',
	});

	const options = (choices, chosen) => choices.map(([value, label]) =>
		`<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');

	// Buttons share the last row of their card.
	const actionsRow = (buttons, id = '') => `<div class="settings-row settings-actions"${id ? ` id="${id}"` : ''}>${buttons}</div>`;

	const field = ({ id, type = 'text', value = '', placeholder = '', off = '' }) =>
		`<input type="${type}" id="${id}" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(value)}"${off}>`;

	const SERVICES = Object.freeze({
		Groq: WorkbenchCopy.ai.groqAddress,
		Mistral: WorkbenchCopy.ai.mistralAddress,
		OpenRouter: WorkbenchCopy.ai.openRouterAddress,
	});

	const fieldError = id => `<p class="field-error" id="${id}-error" hidden></p>`;

	function infoHTML() {
		return `<section class="ai-info" aria-labelledby="ai-info-title">
			<h4 id="ai-info-title">${escapeHtml(COPY.info.title)}</h4>
			<ul>${COPY.info.points.map(point => `<li>${escapeHtml(point)}</li>`).join('')}</ul>
			<p>${escapeHtml(COPY.info.needs)}</p>
		</section>`;
	}

	// What the page opens with: what AI help is until there is a connection,
	// then the one line that names it.
	function headHTML(view) {
		return `${view.notice}${view.status ? `<p class="ai-connected">${escapeHtml(view.status)}</p>` : ''}`;
	}

	const keyPlaceholder = view => (view.keyHeld ? COPY.keyHeld : view.local ? COPY.noKeyNeeded : '');

	function connectionHTML(view) {
		const address = view.fields.baseUrl;
		const known = Object.entries(SERVICES).find(([, url]) => address?.replace(/\/+$/, '') === url);
		const selected = known?.[1] || (address ? 'other' : '');
		const fixedLabel = view.fixedByPack ? COPY.setByPack : COPY.setByOrganisation;
		return card({
			title: COPY.connection,
			rows: [
				settingRow({
					name: COPY.service, controlId: view.fixed ? '' : 'ai-service', hintId: 'ai-address-lock',
					hint: view.fixed ? fixedLabel : '', locked: view.fixed, info: view.fixedByPack ? 'locked' : '',
					control: view.fixed
						? `<span class="settings-row-value ai-locked-service">${escapeHtml(view.serviceName || known?.[0] || view.serviceHost || COPY.otherService)}</span>`
						: `<select id="ai-service">${options([['', COPY.chooseService], ...Object.entries(SERVICES).map(([label, url]) => [url, label]), ['other', COPY.otherService]], selected)}</select>`,
				}),
				`<div id="ai-address-row"${selected ? '' : ' hidden'}>${settingRow({
					name: COPY.address, controlId: 'ai-base-url', info: 'address', words: WORDS.address,
					control: field({ id: 'ai-base-url', type: 'url', value: address,
						off: view.fixed ? ' readonly aria-describedby="ai-address-lock"' : known ? ' readonly' : ' aria-describedby="ai-address-example"' })
						+ `<span id="ai-address-value" tabindex="-1">${escapeHtml(address)}</span>`,
				})}</div>`,
				`<p id="ai-address-example" class="field-hint">${escapeHtml(COPY.addressExample)}</p>`,
				fieldError('ai-base-url'),
				settingRow({ name: COPY.key, controlId: 'ai-key', info: 'key', words: WORDS.key, control: field({ id: 'ai-key', type: 'password', placeholder: keyPlaceholder(view), off: ' aria-describedby="ai-key-risk"' }) + fieldError('ai-key') }),
				`<p id="ai-key-risk" class="field-hint">${escapeHtml(COPY.keyRisk)}</p>`,
				`<div id="ai-model-fields">${view.modelFields.text}</div>`,
				fieldError('ai-model'),
				`<p class="ai-models-status" id="ai-models-status" role="status">${escapeHtml(view.modelsStatus)}</p>`,
				`<div id="ai-zero-retention-row"${view.retentionShown ? '' : ' hidden'}>${switchRow({ name: COPY.retention, checked: view.retention, words: WORDS.retention, attrs: { id: 'ai-zero-retention' } })}</div>`,
				actionsRow(`<button type="button" class="btn btn-primary" data-act="save">${escapeHtml(COPY.save)}</button>
					<button type="button" class="btn btn-secondary" data-act="test">${escapeHtml(COPY.test)}</button>`),
				`<details class="ai-connection-options"><summary>${escapeHtml(COPY.connectionOptions)}</summary>`,
				switchRow({ name: COPY.remember, hint: COPY.rememberHint, checked: view.remember, attrs: { id: 'ai-remember-key' } }),
				`<div id="ai-image-fields">${view.modelFields.images}</div>`,
				settingRow({
					name: COPY.runs, controlId: 'ai-service-class',
					control: `<select id="ai-service-class" data-declared="${escapeHtml(view.serviceClass)}" data-origin="${escapeHtml(view.serviceOrigin)}">${options([['', COPY.notChosen], ...view.classes], view.serviceClass)}</select>`,
				}),
				actionsRow(`${steadyButton({ label: COPY.remove, act: 'remove', kind: 'danger-ghost', off: !view.removable, reason: COPY.nothingToRemove })}
					<button type="button" class="btn btn-secondary" data-act="undo-remove" hidden>${escapeHtml(COPY.undo)}</button>`),
				'</details>',
				`<p class="ai-usage" id="ai-usage"${view.usage ? '' : ' hidden'}>${escapeHtml(view.usage)}</p>`,
			].join(''),
		});
	}

	// One of a feature's own model fields: the text box, or the list.
	const modelRow = (label, id, control) => settingRow({ name: label, controlId: id, control, info: id === 'ai-model' ? 'model' : '' });

	function promptHTML(prompt, index, featureId) {
		const id = `ai-prompt-${featureId}-${index}`;
		return `<div class="ai-prompt-row" data-prompt-key="${escapeHtml(prompt.key)}">
			<label class="field-label" for="${id}">${escapeHtml(prompt.name ? COPY.promptFor(prompt.name) : COPY.prompt)}</label>
			<p class="ai-prompt-state">${escapeHtml(prompt.state)}</p>
			<textarea id="${id}" class="ai-prompt-text" rows="6">${escapeHtml(prompt.text)}</textarea>
			<div class="settings-actions">
				<button type="button" class="btn btn-secondary" data-act="prompt-save">${escapeHtml(COPY.savePrompt)}</button>
				${steadyButton({ label: COPY.useFettle, act: 'prompt-fettle', kind: 'ghost', off: prompt.fettle, reason: COPY.fettleInUse })}
				${prompt.organisation === null ? '' : steadyButton({ label: COPY.useOrganisation, act: 'prompt-organisation', kind: 'ghost', off: prompt.organisation, reason: COPY.organisationInUse })}
			</div>
		</div>`;
	}

	const optionRow = (feature, option) => switchRow({
		name: option.label, checked: option.on,
		attrs: { class: 'ai-context-option', 'data-feature': feature.id, value: option.id, disabled: feature.notOffered,
			'aria-describedby': feature.notOffered ? `ai-unavailable-${feature.id}` : null },
	});

	const promptsHTML = feature => feature.prompts.map((prompt, index) => promptHTML(prompt, index, feature.id)).join('');

	function sentHTML(feature) {
		return `<p><strong>${escapeHtml(COPY.sent)}</strong></p>
			<ul>${feature.sent.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>
			${feature.notes.length ? `<p>${escapeHtml(feature.notes.join(' '))}</p>` : ''}`;
	}

	// The disclosure is a card of its own, so its buttons speak on the status
	// line beside them.
	function moreHTML(feature, advanced) {
		return `<div class="ai-more" data-ai-advanced${advanced ? '' : ' hidden'}>
			<details data-feature-model="${escapeHtml(feature.id)}">
				<summary aria-label="${escapeHtml(COPY.moreName(feature.label))}">${escapeHtml(COPY.more)}</summary>
				<div class="settings-card ai-more-body">
					<div class="ai-feature-model-body">${feature.model}</div>
					<div class="ai-sent">${sentHTML(feature)}</div>
					${feature.options.map(option => optionRow(feature, option)).join('')}
					<div class="ai-prompts">${promptsHTML(feature)}</div>
					<p class="status-line settings-card-status" role="status"></p>
				</div>
			</details>
		</div>`;
	}

	function featureHTML(feature, advanced, kind = '') {
		return `<div class="ai-feature" data-feature="${escapeHtml(feature.id)}">${switchRow({
			name: feature.label, checked: feature.on, hint: feature.notOffered ? COPY.notOffered : '',
			hintId: `ai-unavailable-${feature.id}`,
			attrs: { class: `ai-feature-toggle${kind}`, value: feature.id, disabled: feature.notOffered,
				'aria-describedby': feature.notOffered ? `ai-unavailable-${feature.id}` : null },
		})}${feature.auto.map(option => optionRow(feature, option)).join('')}${moreHTML(feature, advanced)}</div>`;
	}

	function styleRowsHTML(style) {
		return `${settingRow({
			name: COPY.style, words: WORDS.style, hint: style.styleNote, hintId: 'ai-style-note',
			info: style.styleNote === COPY.setByPack && !style.fixedByPack ? 'locked' : '',
			control: `<span class="settings-row-value" id="ai-writing-style-name">${escapeHtml(style.styleName || COPY.neutral)}</span>
				<button type="button" class="btn btn-secondary" data-act="style-import">${escapeHtml(COPY.openStyle)}</button>
				<button type="button" class="btn btn-ghost" data-act="style-remove" aria-label="${escapeHtml(COPY.removeStyleName)}"${style.styleStored ? '' : ' hidden'}>${escapeHtml(COPY.removeStyle)}</button>`,
		})}<div id="ai-writing-style-choice-row"${style.styleChoice ? '' : ' hidden'}>${settingRow({
			name: COPY.styleChoice, controlId: 'ai-writing-style-choice',
			control: `<select id="ai-writing-style-choice">${options(Object.entries(COPY.styleChoices), style.styleChoice)}</select>`,
		})}</div>`;
	}

	function syncWritingButtons(root, writing) {
		const main = root.querySelector('#ai-writing-all');
		const partialOff = root.querySelector('#ai-writing-partial-off');
		const turnOff = writing.allOn && !writing.noneOffered;
		main.dataset.act = turnOff ? 'all-off' : 'all-on';
		main.textContent = turnOff ? COPY.allOff : COPY.allOn;
		main.setAttribute('aria-label', turnOff ? COPY.allOffName : COPY.allOnName);
		main.disabled = writing.noneOffered;
		const scope = root.querySelector('#ai-writing-scope');
		scope.hidden = turnOff;
		if (turnOff) main.removeAttribute('aria-describedby');
		else main.setAttribute('aria-describedby', scope.id);
		partialOff.hidden = !writing.anyOn || turnOff;
		if (partialOff.hidden) {
			delete partialOff.dataset.act;
			if (root.ownerDocument.activeElement === partialOff) main.focus();
		} else partialOff.dataset.act = 'all-off';
	}

	function writingHTML(view) {
		const { writing } = view;
		return card({
			title: COPY.writing,
			rows: [
				`<p id="ai-writing-scope">${escapeHtml(writing.noneOffered ? COPY.notOffered : writing.limited ? COPY.allOnLimited : COPY.allOnScope)}</p>`,
				actionsRow(`<button type="button" class="btn btn-ghost btn-sm" id="ai-writing-all" aria-describedby="ai-writing-scope"></button>
					<button type="button" class="btn btn-ghost btn-sm" id="ai-writing-partial-off" aria-label="${escapeHtml(COPY.allOffName)}" hidden>${escapeHtml(COPY.allOff)}</button>`),
				settingRow({ name: COPY.mode, controlId: 'ai-writing-mode', control: `<select id="ai-writing-mode">${options(Object.entries(COPY.modes), writing.mode)}</select>` }),
				`<div id="ai-writing-style-rows">${styleRowsHTML(writing)}</div>`,
				...writing.features.map(feature => featureHTML(feature, view.advanced)),
			].join(''),
		});
	}

	function checksHTML(view) {
		return card({
			title: COPY.checks,
			rows: switchRow({ name: COPY.pictures, checked: view.checks.pixels, words: WORDS.pictures, hint: COPY.picturesHint,
				hintId: 'ai-pictures-hint', attrs: { id: 'ai-pixels', 'aria-describedby': 'ai-pictures-hint' } })
				+ view.checks.features.map(feature => featureHTML(feature, view.advanced, ' ai-check-toggle')).join(''),
		});
	}

	function coachHTML(view) {
		const { coach } = view;
		return card({
			title: COPY.coach,
			rows: `<div class="ai-feature" data-feature="${escapeHtml(coach.feature.id)}">${switchRow({
				name: COPY.coachSwitch, checked: coach.on, hint: coach.feature.notOffered ? COPY.notOffered : COPY.coachHint,
				hintId: 'ai-unavailable-testing-coach',
				attrs: { id: 'ai-coach', disabled: coach.feature.notOffered, 'aria-describedby': 'ai-unavailable-testing-coach' },
			})}${settingRow({
				name: COPY.grounding, controlId: 'ai-coach-grounding',
				control: `<select id="ai-coach-grounding"${coach.feature.notOffered ? ' disabled aria-describedby="ai-unavailable-testing-coach"' : ''}>${options(coach.groundings.map(id => [id, COPY.groundings[id]]), coach.grounding)}</select>`,
			})}${moreHTML(coach.feature, view.advanced)}</div>`,
		});
	}

	function feedbackHTML(view) {
		if (!view.feedback) return '';
		return card({
			title: COPY.feedback,
			head: '<span class="settings-row-value" id="ai-feedback-count"></span>',
			rows: switchRow({ name: COPY.capture, checked: view.feedback.on, attrs: { id: 'ai-feedback-capture' } })
				+ actionsRow(steadyButton({ label: COPY.exportFeedback, act: 'feedback-export', off: true, reason: COPY.noFeedback, attrs: { 'aria-describedby': 'ai-feedback-empty' } })
					+ steadyButton({ label: COPY.deleteFeedback, act: 'feedback-delete', kind: 'danger-ghost', off: true, reason: COPY.noFeedback, attrs: { 'aria-describedby': 'ai-feedback-empty' } }), 'ai-feedback-actions')
				+ `<p id="ai-feedback-empty">${escapeHtml(COPY.noFeedback)}</p>`
				+ `<div class="ai-feedback-confirm" id="ai-feedback-confirm" role="group" aria-labelledby="ai-feedback-confirm-text" hidden>
					<p id="ai-feedback-confirm-text"></p>
					<div class="settings-actions">
						<button type="button" class="btn btn-danger" data-act="feedback-delete-confirm"></button>
						<button type="button" class="btn btn-secondary" data-act="feedback-delete-cancel"></button>
					</div>
				</div>`,
		});
	}

	function render(view) {
		return `<div class="ai-head">${headHTML(view)}</div>
			<div data-ai-card="connection">${connectionHTML(view)}</div>
			<div class="ai-intro">${view.connected ? '' : infoHTML()}</div>
			<div data-ai-card="writing">${writingHTML(view)}</div>
			<div data-ai-card="checks">${checksHTML(view)}</div>
			<div data-ai-card="coach">${coachHTML(view)}</div>
			<div data-ai-card="feedback">${feedbackHTML(view)}</div>`;
	}

	// The switch beside the page's name.
	function advancedHTML(on) {
		return `<label class="settings-row is-switch ai-advanced"><span class="settings-row-name">${escapeHtml(COPY.advanced)}</span><span class="settings-row-control"><input type="checkbox" role="switch" id="ai-advanced"${on ? ' checked' : ''}></span></label>`;
	}

	function setAdvanced(body, on) {
		body.querySelectorAll('[data-ai-advanced]').forEach(part => { part.hidden = !on; });
	}

	// Brings what follows from a stored change up to date without redrawing a
	// field, so nothing half typed is lost.
	function refresh(root, view) {
		const find = selector => root.querySelector(selector);
		find('.ai-head').innerHTML = headHTML(view);
		find('.ai-intro').innerHTML = view.connected ? '' : infoHTML();
		find('#ai-remember-key').checked = view.remember;
		if (find('#ai-base-url').value.trim() === view.fields.baseUrl) find('#ai-key').placeholder = keyPlaceholder(view);
		WorkbenchSettings.setSteady(find('[data-act="remove"]'), !view.removable);
		find('#ai-usage').textContent = view.usage;
		find('#ai-usage').hidden = !view.usage;
		syncWritingButtons(root, view.writing);
		find('#ai-coach').checked = view.coach.on;
		find('#ai-coach-grounding').value = view.coach.grounding;
		find('#ai-pixels').checked = view.checks.pixels;
		find('#ai-zero-retention').checked = view.retention;
		find('#ai-writing-mode').value = view.writing.mode;
		if (view.feedback) find('#ai-feedback-capture').checked = view.feedback.on;
		[...view.writing.features, ...view.checks.features, view.coach.feature].forEach(feature => {
			const row = find(`.ai-feature[data-feature="${feature.id}"]`);
			const box = row.querySelector('.ai-feature-toggle');
			if (box) box.checked = feature.on;
			[...feature.auto, ...feature.options].forEach(option => {
				const control = Array.from(row.querySelectorAll('.ai-context-option')).find(box => box.value === option.id);
				if (control) control.checked = option.on;
			});
			row.querySelector('.ai-sent').innerHTML = sentHTML(feature);
		});
	}

	return Object.freeze({ COPY, WORDS, render, refresh, keyPlaceholder, promptHTML, styleRowsHTML, modelRow, advancedHTML, setAdvanced });
}));
