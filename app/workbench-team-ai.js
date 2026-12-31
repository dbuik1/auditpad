/* Auditpad Workbench – the AI settings a team shares in its organisation pack.

   One form writes the organisation AI settings document: the service
   everyone uses, the models they can choose, and the features they can turn
   on. The document names no key; each person adds their own. The same
   document gives the two files an IT team installs on managed computers.

   Where the model runs has no place in the document. It decides here whether
   the contract question can be answered, and only that answer is written.

   UMD: browser global `WorkbenchTeamAi`, module in Node
   (tests/js/smoke_pack_maker.js). The scripts it uses may load after it, so
   each is looked up when it is needed. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory({
			get Ai() { return require('./fettle-ai.js'); },
			get AiStyle() { return require('./workbench-ai-style.js'); },
			get KeyCheck() { return require('./workbench-key-check.js'); },
			get Copy() { return require('./workbench-copy.js'); },
		});
	} else {
		root.WorkbenchTeamAi = factory({
			get Ai() { return root.FettleAi; },
			get AiStyle() { return root.WorkbenchAiStyle; },
			get KeyCheck() { return root.WorkbenchKeyCheck; },
			get Copy() { return root.WorkbenchCopy; },
		});
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (use) {
	'use strict';

	const SETTINGS_STORE = 'a11yAiSettings';
	const PLACEHOLDER_ID = 'organisation-ai';
	const SCRIPT_FILE = 'organisation-config.js';
	const POLICY_FILE = 'fettle-ai-policy.json';

	const COPY = Object.freeze({
		heading: 'AI settings for your team',
		fill: 'Fill in from my AI settings',
		noOwn: 'There are no AI settings on this device to copy.',
		filled: 'Filled in from your AI settings. Your key was not copied.',
		intro: 'Set one service for the team. If it requires a key, each person enters their own in AI help.',
		serviceName: 'Service name (optional)',
		serviceNamePlace: 'in the service name',
		serviceNameError: 'Enter a service name of up to 120 characters.',
		address: 'Service address',
		addressExample: 'https://ai.example.org/v1',
		addressHint: 'Get the API address from your service or IT team.',
		modelsHint: 'Copy the model IDs from the service’s model list. Leave this blank to let people choose from the service.',
		runsHint: 'Ask your IT team where the service runs and what it can receive.',
		promptsHint: 'Prompts from the existing settings are carried into the Auditpad pack.',
		filesHint: 'For an IT-managed installation, download the Workbench configuration or the Scanner policy. For a shared Auditpad pack, select Add to the Auditpad pack below.',
		models: 'Models people can choose, one on each line',
		runs: 'Where the model runs',
		runsNone: 'Not chosen',
		runsChoices: Object.freeze({
			institution: 'On our own servers',
			contracted: 'On a cloud service we have a contract with',
			standard: 'On any other service',
		}),
		contract: 'Our contract lets this service receive client reports',
		features: 'Features people can use',
		scannerFeatures: 'AI help in the Scanner',
		prompts: count => `Includes ${count} ${count === 1 ? 'prompt' : 'prompts'}`,
		removePrompts: 'Remove',
		itFiles: 'Files for your IT team',
		workbenchFile: 'Download Workbench file',
		scannerFile: 'Download Scanner file',
		downloaded: fileName => `${fileName} downloaded.`,
		cancel: 'Cancel',
		add: 'Add to the Auditpad pack',
		addressError: 'Enter an address that starts https://, with no user name, ? or #.',
		modelsError: 'Enter each model once, exactly as the service names it, with no spaces.',
		featuresError: 'A prompt in these settings is for a feature that is off. Turn that feature on, or remove the prompts.',
		addressKey: 'This address seems to hold a key or password. Take it out, then try again.',
		modelsKey: 'This list seems to hold a key or password. Take it out, then try again.',
		promptsKey: 'A prompt in these settings seems to hold a key or password. Remove the prompts, then try again.',
		otherKey: where => `These settings seem to hold a key or password ${where}. Take it out, then try again.`,
		credential: (kind, where) => `These settings contain a credential ${where} (${kind}). Take it out, then try again.`,
		promptCredential: kind => `A prompt contains a credential (${kind}). Remove the prompts, then try again.`,
		addressPlace: 'in the service address',
		modelsPlace: 'in the list of models',
		promptsPlace: 'in a prompt',
		otherError: details => `These settings could not be used: ${details}.`,
	});

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	const builtIds = () => use.Ai.AI_FEATURES.filter(entry => entry.built).map(entry => entry.id);
	const idsFor = product => use.Ai.featuresForProduct(product).map(entry => entry.id);

	/* The form's values for a document, or for none. `kept` holds what the
	   form does not show and writes back unchanged. */
	function valuesFrom(document) {
		const source = isObject(document) ? document : {};
		const service = isObject(source.service) ? source.service : {};
		const models = isObject(source.models) ? source.models : {};
		const named = ['writing', 'coach', 'vision'].map(kind => models[kind]).filter(id => typeof id === 'string' && id);
		const allowed = Array.isArray(models.allowed) ? use.Ai.normaliseModels(models.allowed).map(entry => entry.id) : [];
		const contracted = service.contractedForClientMaterial === true;
		return {
			serviceName: String(service.name || ''),
			address: String(service.baseUrl || ''),
			models: Array.from(new Set(allowed.length ? allowed : named)),
			runs: contracted ? 'contracted' : '',
			contract: contracted,
			features: Array.isArray(source.offeredFeatures) ? source.offeredFeatures.filter(id => builtIds().includes(id)) : builtIds(),
			prompts: Array.isArray(source.promptOverrides) ? source.promptOverrides : [],
			kept: { id: source.id, revision: source.revision, name: source.name, writingStyle: source.writingStyle, authentication: service.authentication, models },
		};
	}

	/* The person's own settings as form values, or null when they have none.
	   Only the fields named here are read, so a key can never be among them. */
	function valuesFromOwn(storage, current) {
		let own = null;
		try { own = JSON.parse(storage.getItem(SETTINGS_STORE) || 'null'); } catch (error) { own = null; }
		if (!isObject(own) || !String(own.baseUrl || '').trim()) return null;
		const chosen = isObject(own.featureModels) ? Object.values(own.featureModels) : [];
		const models = use.Ai.normaliseModels([own.model, own.visionModel, ...chosen].filter(id => typeof id === 'string' && id)).map(entry => entry.id);
		const runs = Object.prototype.hasOwnProperty.call(COPY.runsChoices, own.serviceClass) ? own.serviceClass : '';
		const kept = { writing: own.model, vision: own.visionModel };
		return Object.assign({}, current, {
			serviceName: own.baseUrl.trim().replace(/\/+$/, '') === current.address.trim().replace(/\/+$/, '') ? current.serviceName : '',
			address: String(own.baseUrl).trim(),
			models,
			runs,
			contract: false,
			features: isObject(own.features)
				? idsFor('workbench').filter(id => own.features[id] === true).concat(idsFor('scanner'))
				: current.features,
			kept: Object.assign({}, current.kept, {
				authentication: own.localNoKey === true && use.Ai.isLoopbackAddress(own.baseUrl) ? 'none' : 'personal-key',
				models: kept,
			}),
		});
	}

	/* The document the values make. `pack` is { name, publisher }, whose name
	   and domain stand in for an id and a name nobody is asked for. */
	function documentFrom(values, pack) {
		const kept = values.kept || {};
		const models = {};
		['writing', 'coach', 'vision'].forEach(kind => {
			const id = isObject(kept.models) ? kept.models[kind] : '';
			if (id && values.models.includes(id)) models[kind] = id;
		});
		if (!models.writing && values.models.length === 1) models.writing = values.models[0];
		if (values.models.length) models.allowed = values.models.slice();
		const service = {
			baseUrl: values.address.trim(),
			authentication: kept.authentication === 'none' && use.Ai.isLoopbackAddress(values.address) ? 'none' : 'personal-key',
		};
		if (values.serviceName?.trim()) service.name = values.serviceName.trim();
		if (values.runs === 'contracted' && values.contract) service.contractedForClientMaterial = true;
		const document = {
			format: use.AiStyle.ORGANISATION_FORMAT,
			version: use.AiStyle.ORGANISATION_VERSION,
			id: kept.id || PLACEHOLDER_ID,
			revision: Number.isInteger(kept.revision) && kept.revision > 0 ? kept.revision + 1 : 1,
			service,
			offeredFeatures: values.features.slice(),
		};
		if (kept.name) document.name = kept.name;
		if (Object.keys(models).length) document.models = models;
		if (kept.writingStyle !== undefined) document.writingStyle = kept.writingStyle;
		if (values.prompts.length) document.promptOverrides = values.prompts;
		return nameForPack(document, pack);
	}

	// Gives settings made before the pack had a name the pack's own.
	function nameForPack(document, pack) {
		const named = Object.assign({}, document);
		const domain = pack && pack.publisher ? String(pack.publisher).replace(/[^a-z0-9]+/g, '-').slice(0, 60) : '';
		if (named.id === PLACEHOLDER_ID && domain) named.id = domain;
		if (!named.name && pack && pack.name) named.name = String(pack.name).trim().slice(0, 120);
		return named;
	}

	// Which row each of the validator's problems belongs to.
	function problemsByRow(errors) {
		const rows = { serviceName: false, address: false, models: false, features: false, other: [] };
		errors.forEach(message => {
			if (/^service\.(baseUrl|authentication)/.test(message)) rows.address = true;
			else if (message.startsWith('service.name')) rows.serviceName = true;
			else if (/^models/.test(message)) rows.models = true;
			else if (/^(offeredFeatures|prompt override)/.test(message)) rows.features = true;
			else rows.other.push(message);
		});
		return rows;
	}

	// Text these settings are refused for wherever they are opened, so asking
	// whether to keep it would lead to a file nobody can use.
	function refusedOnOpening(value) {
		if (typeof value === 'string') return use.Ai.looksLikeCredential(value);
		return !!value && typeof value === 'object' && Object.values(value).some(refusedOnOpening);
	}

	const refusedPlace = value => use.KeyCheck.place({ field: Object.keys(value).find(name => refusedOnOpening(value[name])) });

	/* Null, or the first key in the settings: which row of the form it is on,
	   where it is, and `guess` when the person has to be asked. */
	function keyIn(document) {
		const parts = [
			['serviceName', document.service?.name, COPY.serviceNamePlace],
			['address', document.service, COPY.addressPlace],
			['models', document.models, COPY.modelsPlace],
			['prompts', document.promptOverrides, COPY.promptsPlace],
			['other', document, ''],
		];
		const found = parts.map(([row, value, words]) => {
			const key = use.KeyCheck.inValue(value);
			if ((!key || !key.sure) && refusedOnOpening(value)) return { row, where: refusedPlace(value), guess: null };
			return key && { row, where: words || use.KeyCheck.place(key), kind: key.kind, guess: key.sure ? null : Object.assign({}, key, words ? { words } : {}) };
		}).filter(Boolean);
		return found.find(key => !key.guess) || found[0] || null;
	}

	function make(doc, tag, attrs, children) {
		const node = doc.createElement(tag);
		Object.entries(attrs || {}).forEach(([name, value]) => {
			if (value === null || value === undefined || value === false) return;
			if (name === 'text') node.textContent = value;
			else node.setAttribute(name, value === true ? '' : String(value));
		});
		(children || []).filter(Boolean).forEach(child => node.appendChild(child));
		return node;
	}

	/* The form, as an element. `options` is { window, document, pack,
	   download(fileName, text, mediaType), onAdd(document), onCancel }, where
	   `document` is an organisation AI settings document to start from. */
	function form(options) {
		const { window: view, pack, download, onAdd, onCancel } = options;
		const doc = view.document;
		let values = valuesFrom(options.document);
		const button = (act, text, kind) => make(doc, 'button', { type: 'button', class: `btn btn-${kind || 'secondary'}`, 'data-act': act, text });
		function addButton() {
			const add = button('add', COPY.add, 'primary');
			add.insertAdjacentHTML('afterbegin', view.WorkbenchUtils.icon('plus'));
			return add;
		}
		const error = id => make(doc, 'p', { class: 'field-error', id });
		const row = (label, control, ...notes) => make(doc, 'div', { class: 'settings-row' }, [
			make(doc, 'div', { class: 'settings-row-text' }, [label]),
			make(doc, 'div', { class: 'settings-row-control' }, [control, ...notes]),
		]);
		const name = (id, text) => make(doc, 'label', { class: 'settings-row-name', for: id, text });

		const hint = (id, text) => make(doc, 'p', { class: 'field-hint', id, text });
		const serviceName = make(doc, 'input', { type: 'text', id: 'team-ai-service-name', class: 'text-input', maxlength: '120', 'aria-describedby': 'team-ai-service-name-error' });
		const address = make(doc, 'input', { type: 'url', id: 'team-ai-address', class: 'text-input', autocomplete: 'off', spellcheck: 'false', placeholder: COPY.addressExample, 'aria-describedby': 'team-ai-address-hint team-ai-address-error' });
		const models = make(doc, 'textarea', { id: 'team-ai-models', class: 'text-input', rows: 4, spellcheck: 'false', 'aria-describedby': 'team-ai-models-hint team-ai-models-error' });
		const runs = make(doc, 'select', { id: 'team-ai-runs', 'aria-describedby': 'team-ai-runs-hint' }, [['', COPY.runsNone], ...Object.entries(COPY.runsChoices)].map(([value, text]) => make(doc, 'option', { value, text })));
		const contract = make(doc, 'input', { type: 'checkbox', role: 'switch', id: 'team-ai-contract' });
		const contractRow = make(doc, 'label', { class: 'settings-row is-switch' }, [
			make(doc, 'span', { class: 'settings-row-text' }, [make(doc, 'span', { class: 'settings-row-name', text: COPY.contract })]),
			make(doc, 'span', { class: 'settings-row-control' }, [contract]),
		]);
		const errors = { serviceName: error('team-ai-service-name-error'), address: error('team-ai-address-error'), models: error('team-ai-models-error'), features: error('team-ai-features-error') };
		const tick = (id, text) => make(doc, 'label', { class: 'settings-row is-tick' }, [
			make(doc, 'input', { type: 'checkbox', 'data-feature': id }),
			make(doc, 'span', { class: 'settings-row-text' }, [make(doc, 'span', { class: 'settings-row-name', text })]),
		]);
		const labels = use.Copy.ai.featureLabels;
		const features = make(doc, 'fieldset', { class: 'team-ai-features', 'aria-describedby': 'team-ai-features-error' }, [
			make(doc, 'legend', { class: 'settings-row-name', text: COPY.features }),
			errors.features,
			...idsFor('workbench').map(id => tick(id, labels[id] || id)),
			tick('scanner', COPY.scannerFeatures),
		]);
		const promptsName = make(doc, 'span', { class: 'settings-row-name' });
		promptsName.id = 'team-ai-prompts-name';
		const removePrompts = button('remove-prompts', COPY.removePrompts);
		removePrompts.setAttribute('aria-describedby', 'team-ai-prompts-name team-ai-prompts-hint team-ai-other-error');
		const promptsRow = row(promptsName, removePrompts, hint('team-ai-prompts-hint', COPY.promptsHint));
		const status = make(doc, 'p', { class: 'status-line', role: 'status' });
		const other = make(doc, 'p', { class: 'field-error', id: 'team-ai-other-error', role: 'alert', tabindex: '-1' });
		const root = make(doc, 'section', { class: 'settings-card team-ai-form' }, [
			make(doc, 'div', { class: 'settings-card-head' }, [make(doc, 'h4', { tabindex: '-1', text: COPY.heading }), button('fill', COPY.fill)]),
			make(doc, 'p', { class: 'field-hint', text: COPY.intro }),
			make(doc, 'div', { class: 'settings-card-rows' }, [
				row(name(serviceName.id, COPY.serviceName), serviceName, errors.serviceName),
				row(name(address.id, COPY.address), address, hint('team-ai-address-hint', COPY.addressHint), errors.address),
				row(name(models.id, COPY.models), models, hint('team-ai-models-hint', COPY.modelsHint), errors.models),
				row(name(runs.id, COPY.runs), runs, hint('team-ai-runs-hint', COPY.runsHint)),
				contractRow,
				promptsRow,
				features,
			]),
			make(doc, 'details', { class: 'team-ai-files' }, [
				make(doc, 'summary', { text: COPY.itFiles }),
				make(doc, 'p', { class: 'field-hint', text: COPY.filesHint }),
				make(doc, 'div', { class: 'pack-trust-actions' }, [button('workbench-file', COPY.workbenchFile), button('scanner-file', COPY.scannerFile)]),
			]),
			other,
			status,
			make(doc, 'div', { class: 'pack-trust-actions' }, [addButton(), button('cancel', COPY.cancel)]),
		]);

		function drawContract() {
			contract.disabled = runs.value !== 'contracted';
			contract.checked = !contract.disabled && values.contract;
		}

		function draw() {
			serviceName.value = values.serviceName;
			address.value = values.address;
			models.value = values.models.join('\n');
			runs.value = values.runs;
			drawContract();
			root.querySelectorAll('[data-feature]').forEach(box => {
				const id = box.getAttribute('data-feature');
				box.checked = id === 'scanner' ? idsFor('scanner').some(entry => values.features.includes(entry)) : values.features.includes(id);
			});
			promptsRow.hidden = !values.prompts.length;
			promptsName.textContent = COPY.prompts(values.prompts.length);
		}

		function clearErrors() {
			Object.values(errors).forEach(entry => { entry.textContent = ''; });
			other.textContent = '';
			[serviceName, address, models].forEach(input => input.removeAttribute('aria-invalid'));
		}

		// Shows the key's row what is wrong. Never shows the key.
		function showKey(key) {
			const fields = { serviceName, address, models };
			const identified = key.kind ? COPY.credential(key.kind, key.where) : '';
			if (key.row === 'serviceName') errors.serviceName.textContent = identified || COPY.otherKey(key.where);
			else if (key.row === 'address') errors.address.textContent = identified || COPY.addressKey;
			else if (key.row === 'models') errors.models.textContent = identified || COPY.modelsKey;
			else if (key.row === 'prompts') other.textContent = key.kind ? COPY.promptCredential(key.kind) : COPY.promptsKey;
			else other.textContent = identified || COPY.otherKey(key.where);
			const field = fields[key.row];
			if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
			else if (key.row === 'prompts') removePrompts.focus();
			else other.focus();
		}

		// The document the form holds, or null after showing each problem on
		// its own row.
		function checkedDocument(document) {
			const checked = use.AiStyle.validateOrganisationDocument(document);
			if (checked.ok) return document;
			const rows = problemsByRow(checked.errors);
			if (rows.serviceName) { errors.serviceName.textContent = COPY.serviceNameError; serviceName.setAttribute('aria-invalid', 'true'); }
			if (rows.address) { errors.address.textContent = COPY.addressError; address.setAttribute('aria-invalid', 'true'); }
			if (rows.models) { errors.models.textContent = COPY.modelsError; models.setAttribute('aria-invalid', 'true'); }
			if (rows.features) errors.features.textContent = COPY.featuresError;
			if (rows.other.length) other.textContent = COPY.otherError(rows.other.slice(0, 3).join('; '));
			const first = rows.serviceName ? serviceName : rows.address ? address : rows.models ? models : rows.features ? features.querySelector('input') : other;
			first.focus();
			return null;
		}

		function currentDocument() {
			values.serviceName = serviceName.value;
			values.address = address.value;
			values.models = models.value.split('\n').map(line => line.trim()).filter(Boolean);
			return documentFrom(values, pack);
		}

		let asking = false;

		// Runs `next` with the form's document. It runs at once where there is
		// nothing to ask, so a download keeps the click that started it. The
		// form is read again after each answer, and one question is open at a
		// time.
		async function withDocument(next) {
			if (asking) return;
			clearErrors();
			status.textContent = '';
			let key = keyIn(currentDocument());
			if (key && key.guess) {
				asking = true;
				try { key = await use.KeyCheck.settle(() => keyIn(currentDocument())); } finally { asking = false; }
				if (!root.isConnected) return;
			}
			if (key) { showKey(key); return; }
			const ready = checkedDocument(currentDocument());
			if (ready) next(ready);
		}

		function saveFile(kind) {
			withDocument(document => {
				const files = use.AiStyle.organisationFiles(document);
				if (kind === 'script') download(SCRIPT_FILE, files.script, 'text/javascript');
				else download(POLICY_FILE, files.policy, 'application/json');
				status.textContent = COPY.downloaded(kind === 'script' ? SCRIPT_FILE : POLICY_FILE);
			});
		}

		root.addEventListener('change', event => {
			if (event.target === runs) { values.runs = runs.value; drawContract(); }
			else if (event.target === contract) values.contract = contract.checked;
			else if (event.target.hasAttribute('data-feature')) {
				const id = event.target.getAttribute('data-feature');
				const ids = id === 'scanner' ? idsFor('scanner') : [id];
				values.features = values.features.filter(entry => !ids.includes(entry)).concat(event.target.checked ? ids : []);
			}
		});
		root.addEventListener('click', event => {
			const pressed = event.target.closest('[data-act]');
			if (!pressed) return;
			event.stopPropagation();
			const act = pressed.getAttribute('data-act');
			if (act === 'fill') {
				values.serviceName = serviceName.value;
				values.address = address.value;
				const own = valuesFromOwn(view.localStorage, values);
				clearErrors();
				if (own) { values = own; draw(); }
				status.textContent = own ? COPY.filled : COPY.noOwn;
			} else if (act === 'remove-prompts') {
				values.serviceName = serviceName.value;
				values.address = address.value;
				values.models = models.value.split('\n');
				values.prompts = [];
				clearErrors();
				draw();
				address.focus();
			} else if (act === 'workbench-file') saveFile('script');
			else if (act === 'scanner-file') saveFile('policy');
			else if (act === 'cancel') onCancel();
			else if (act === 'add') withDocument(onAdd);
		});
		draw();
		return root;
	}

	return Object.freeze({ COPY, documentFrom, form, nameForPack, valuesFrom, valuesFromOwn });
}));
