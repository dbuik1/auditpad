/* Auditpad Workbench – the window every file is opened in.
   One window for every file a person can hold. It says what the chosen file
   is from what the file holds, and offers one named button for it. The
   button that opened the window sets the title and the steps above the box
   and nothing else, except that Start a retest leads with the retest
   when the file is an audit.

   start(host)                 lends the window its host, and takes files
                               dropped on the page. Called again it only
                               changes the host.
   open({ from, returnFocus, files })
                               from is 'open', 'scanner', 'feedback',
                               'retest' or 'style'.
   isOpen(), close()

   The host reads and writes the audit; this module never does. Each route on
   `host.routes` resolves to true once the page is reloading or the work is
   done, to a function to run once the window has closed, or to false when
   nothing changed and the window stays. An audit route can return
   { needsBackup: true } to offer backup and an explicit continuation.

   Setup supplies the values it wrote. For a pack, takeCopy() and
   whatReplaced() find the replaced values. putBack() restores the values
   the copy covers. The copy holds no AI key.

   UMD: browser global `WorkbenchOpenFile`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'), require('./picker-markup.js'), require('./workbench-copy.js'));
	} else {
		root.WorkbenchOpenFile = factory(root.WorkbenchUtils, root.FettlePicker, root.WorkbenchCopy);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils, FettlePicker, WorkbenchCopy) {
	'use strict';

	const { escapeHtml, icon } = WorkbenchUtils;
	const several = (count, one, many) => `${count} ${count === 1 ? one : many}`;

	const COPY = Object.freeze({
		titles: Object.freeze({
			open: 'Open a file',
			scanner: 'Import Scanner findings',
			feedback: 'Import review feedback',
			retest: WorkbenchCopy.retest.confirmLabel,
			style: 'Open a writing style',
		}),
		close: 'Close',
		fromHeading: 'Where this comes from',
		steps: Object.freeze({
			scanner: Object.freeze(['Scan a page with Auditpad Scanner.', 'In the Scanner, press Export as JSON.', 'Open that file here.']),
			feedback: Object.freeze(['Send your Word report to a reviewer.', 'They add comments in Word.', 'Open their Word file here.']),
			retest: Object.freeze(['Find the earlier audit file.', 'Open it here.']),
		}),
		getScanner: 'Get Auditpad Scanner',
		newTab: '(opens in a new tab)',
		drop: 'Drop a file here',
		dropActive: 'Let go to open it',
		choose: 'Choose a file',
		practice: 'Files do not open in the practice audit. Leave the tutorial first.',
		stays: 'Everything stays on this device.',
		folder: WorkbenchCopy.teamPack.openFolder,
		makeStyle: 'Make one from our style guide',
		reading: 'Reading the file…',
		working: 'Opening the file…',
		oneFile: 'Open one file at a time.',
		another: 'Choose another file',
		reportSetup: 'Use it in Report setup',
		audit: 'This is an audit',
		openAudit: 'Open this audit',
		retest: WorkbenchCopy.retest.confirmLabel,
		scanner: 'This is a Scanner file',
		scannerLine: (findings, pages) => `${several(findings, 'finding', 'findings')} from ${several(pages, 'page', 'pages')}`,
		addFindings: count => `Add ${several(count, 'finding', 'findings')}`,
		addAnswers: count => `Add ${several(count, 'answer', 'answers')}`,
		addScan: 'Add this scan',
		wordComments: 'This Word file has comments',
		addComments: count => `Add ${several(count, 'comment', 'comments')}`,
		wordReport: 'This Word file has no comments',
		wordTemplate: 'This is a Word template',
		feedback: 'These are review comments',
		noFeedback: 'This file has no review comments',
		setup: 'This is a setup file',
		setupParts: 'Parts of this setup',
		useParts: 'Use the ticked parts',
		useSetup: 'Use this setup',
		theirPreferences: 'Their preferences',
		replacesYours: 'Replaces yours',
		replacesNeutral: 'Replaces neutral',
		adds: count => `Adds ${count}`,
		setByPack: 'Set by your Auditpad pack',
		noneTicked: 'Tick at least one part to use.',
		sign: 'Sign the Auditpad pack',
		pack: 'This is an Auditpad pack',
		usePack: 'Use this Auditpad pack',
		chooseKeys: 'Choose the Auditpad pack’s key file',
		notKeys: 'That is not the Auditpad pack’s key file. Choose auditpad-keys.json, which is saved beside the pack.',
		locked: 'This Auditpad pack needs its passphrase page',
		howToOpen: 'How to open it',
		packKey: 'This is an Auditpad pack key',
		keepPrivate: 'Keep this file somewhere private.',
		publisherKeys: 'This file goes with an Auditpad pack',
		choosePack: 'Choose the Auditpad pack',
		source: 'Auditpad can use this in Report setup',
		folderSource: 'Ask your team for the shared folder that holds your Auditpad pack.',
		folderEmpty: 'There is no Auditpad pack in that folder. Choose the folder your team shares.',
		folderMixed: 'That folder has Auditpad packs from more than one organisation. Choose the pack file instead.',
		folderFailed: 'Auditpad could not read that folder. Choose it again, or choose the Auditpad pack file instead.',
		folderOther: publisher => `The Auditpad packs in that folder are not from ${publisher}, whose pack you use. Choose the pack file instead.`,
		failed: 'This file did not open. Check your audit, then try again.',
		nameHidden: 'A file with a key in its name',
		notRead: 'Auditpad could not read this file. Try again, or choose another file.',
		undo: 'Undo',
		setupUsed: Object.freeze({
			report: 'Setup opened. Next, see your report format in Final report.',
			checks: 'Setup opened. Next, carry on with your checks.',
			writingStyle: 'Setup opened. Next, see your writing style on Settings › AI help.',
			ai: 'Setup opened. Next, check the service on Settings › AI help.',
			preferences: 'Setup opened. Next, open Settings › My setup.',
		}),
		setupActions: Object.freeze({ report: 'Open Final report', ai: 'Open AI help', setup: 'Open My setup' }),
		keyRemoved: 'Enter your AI key again for the new address.',
		leftOut: count => (count === 1 ? '1 preference could not be used.' : `${count} preferences could not be used.`),
		undone: 'Undone. Everything the file changed is back as it was.',
		undoneAudit: 'Undone. Your audit is back as it was. Next, carry on where you left off.',
		undoneKept: 'Undone. Your audit is open again. The one you opened has changes, so it stays in All audits.',
		undoneKey: 'Next, enter your AI key again on Settings › AI help.',
		undoneComments: 'Undone. The comments you added are gone.',
		commentsNotSaved: 'Your browser could not save the comments. Free some space, then try again.',
		commentsSaveHeading: 'Could not save review comments',
		commentsNotUndone: 'Your browser could not restore the earlier comments. Free some space, then try again.',
		auditChanged: 'This Undo belongs to a different audit. Check All audits for your earlier audit.',
		noAuditUndo: 'This change cannot be undone. Back up the current audit before continuing.',
		continueWithoutUndo: 'Continue without Undo',
		keepsAudit: 'The open audit stays in All audits.',
		replacesAudit: 'The file replaces the open audit.',
		setupPartlyUndone: 'Changes made since you opened the file were kept.',
		notUndone: 'This could not be undone, and nothing has changed. Reload the page, then look in All audits for your earlier audit.',
		settingsNotUndone: 'Your browser could not put the earlier setup back, so nothing has changed. Free some space, then try again.',
		changedHeading: 'Undo your later changes too?',
		changedMessage: 'You have made changes since you opened this file. Undo removes them as well.',
		changedConfirm: 'Undo everything',
		changedCancel: 'Keep my changes',
		returnHeading: 'Return to the earlier audit?',
		returnMessage: 'Your changes to this audit will stay in All audits.',
		returnConfirm: 'Open earlier audit',
	});

	const AI_SETTINGS_KEY = 'a11yAiSettings';
	const AI_KEY = 'a11yAiKey';
	const AI_KEY_ORIGIN = 'a11yAiKeyOrigin';
	const AI_SESSION_KEY = 'fettleAiConfig';
	const REPORT_SOURCES = Object.freeze(['wordTemplate', 'setupSource']);
	// The failures a different key file can put right.
	const KEY_FILE_CODES = Object.freeze(['key-file-unreachable', 'key-file-invalid', 'key-file-other-publisher', 'chosen-key-mismatch']);

	/* ---- What a setup file or a pack replaced ---- */

	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const has = (object, name) => Object.prototype.hasOwnProperty.call(object, name);

	function parsed(text) {
		try {
			const value = JSON.parse(text);
			return isObject(value) ? value : null;
		} catch (error) { return null; }
	}

	function withoutAiKey(text) {
		const value = parsed(text);
		if (!value || value.apiKey === undefined) return text;
		delete value.apiKey;
		return JSON.stringify(value);
	}

	function copiedKeys(view) {
		const { WorkbenchTeamBundle: Bundle, WorkbenchSettingsFile: Settings, WorkbenchPackWizard: Wizard } = view;
		const pack = [...Object.values(Bundle.SEED_KEYS), Bundle.PROVENANCE_KEY];
		return {
			local: [...Settings.PREFERENCES.map(pref => pref.storageKey), ...Object.values(Wizard.LOCAL_STORAGE_KEYS), AI_SETTINGS_KEY, ...pack],
			session: [...pack, AI_SESSION_KEY],
		};
	}

	const texts = (storage, keys) => Object.fromEntries(keys.map(key => [key, withoutAiKey(storage.getItem(key))]));

	const holdsAiKey = env => !!env.localStorage.getItem(AI_KEY) || !!parsed(env.sessionStorage.getItem(AI_SESSION_KEY))?.apiKey;

	async function keptTemplate(env) {
		const store = env.templateStore;
		if (!store || !await store.available()) return null;
		return await store.get() || null;
	}

	async function takeCopy(view, env) {
		const keys = copiedKeys(view);
		return {
			local: texts(env.localStorage, keys.local),
			session: texts(env.sessionStorage, keys.session),
			template: await keptTemplate(env),
			aiKey: holdsAiKey(env),
		};
	}

	const templateText = (view, record) => (record
		? JSON.stringify({ name: record.name, data: view.WorkbenchTeamBundle.encodeBase64(record.bytes), mapping: record.mapping || null })
		: '');

	// The parts of `before` that are no longer in force, as plain JSON.
	async function whatReplaced(view, env, before) {
		const now = await takeCopy(view, env);
		const changed = area => Object.fromEntries(Object.entries(before[area]).filter(([key, text]) => now[area][key] !== text));
		const out = { local: changed('local'), session: changed('session'), keyLost: before.aiKey && !now.aiKey };
		const was = templateText(view, before.template);
		if (was !== templateText(view, now.template)) out.template = was;
		return out;
	}

	// The stored values a record would replace, for telling whether they have
	// changed since.
	function currentValues(record, env) {
		return JSON.stringify([texts(env.localStorage, Object.keys(record.local)), texts(env.sessionStorage, Object.keys(record.session))]);
	}

	function eligibleUndo(view, env, record, nowTemplate) {
		if (!record.written) return { record, skipped: false };
		const { written, ...previous } = record;
		let skipped = false;
		const eligible = (area, storage) => Object.fromEntries(Object.entries(previous[area]).filter(([key]) => {
			if (previous.connection && key === AI_SESSION_KEY) return true;
			const unchanged = view.WorkbenchSetupFile.undoText(key, storage.getItem(key)) === written[area][key];
			if (!unchanged) skipped = true;
			return unchanged;
		}));
		const kept = { ...previous, local: eligible('local', env.localStorage), session: eligible('session', env.sessionStorage) };
		if (has(previous.local, AI_SETTINGS_KEY) && !has(kept.local, AI_SETTINGS_KEY)) {
			delete kept.session[AI_SESSION_KEY];
			kept.connection = false;
			kept.keyLost = false;
		}
		if (has(previous, 'template') && templateText(view, nowTemplate) !== written.template) {
			delete kept.template;
			skipped = true;
		}
		return { record: kept, skipped };
	}

	function restoredConnection(view, env, record) {
		const aiPackKey = view.WorkbenchTeamBundle.SEED_KEYS.aiOrganisation;
		const changesPack = has(record.local, aiPackKey) || has(record.session, aiPackKey);
		const changesSettings = has(record.local, AI_SETTINGS_KEY);
		if (!changesPack && !(record.connection ?? (changesSettings || has(record.session, AI_SESSION_KEY)))) return null;
		const tabText = has(record.session, aiPackKey) ? record.session[aiPackKey] : env.sessionStorage.getItem(aiPackKey);
		const localText = has(record.local, aiPackKey) ? record.local[aiPackKey] : env.localStorage.getItem(aiPackKey);
		const organisation = view.FettleAiOrganisation || JSON.parse(localText || tabText || '[]')?.[0];
		const settings = parsed(changesSettings ? record.local[AI_SETTINGS_KEY] : env.localStorage.getItem(AI_SETTINGS_KEY)) || {};
		const session = has(record.session, AI_SESSION_KEY) ? parsed(record.session[AI_SESSION_KEY]) : null;
		const baseUrl = organisation?.service?.baseUrl || settings.baseUrl;
		return view.WorkbenchSetupFile.connectionPlan(env, settings, { baseUrl, session, keepDevice: changesPack });
	}

	/* Restores eligible values. Resolves to { ok, keyLost, skipped? }. */
	async function putBack(view, env, requested) {
		const failure = { ok: false, keyLost: false };
		let nowTemplate;
		let templateWritten = false;
		const putTemplate = template => template ? env.templateStore.put(template) : env.templateStore.remove();
		try {
			nowTemplate = has(requested, 'template') ? await keptTemplate(env) : null;
			const { record, skipped } = eligibleUndo(view, env, requested, nowTemplate);
			if (has(record, 'template')) {
				const now = currentValues(record, env);
				const previous = parsed(record.template);
				const template = previous && { name: previous.name, bytes: view.WorkbenchTeamBundle.decodeBase64(previous.data), mapping: previous.mapping };
				if (!env.templateStore || !await putTemplate(template)) return failure;
				templateWritten = true;
				if (now !== currentValues(record, env)) throw new Error('The settings changed during Undo');
			}
			const connection = restoredConnection(view, env, record);
			const local = Object.entries(record.local).filter(([key]) => !connection || key !== AI_SETTINGS_KEY);
			const session = Object.entries(record.session).filter(([key]) => key !== AI_SESSION_KEY);
			const result = view.WorkbenchSetupFile.writeStorage(env, { local, session, connection });
			if (!result.ok) throw new Error('The browser refused Undo');
			return { ok: true, keyLost: !!record.keyLost || result.keyRemoved, skipped, connectionChanged: !!connection };
		} catch (error) {
			if (templateWritten) {
				try { await putTemplate(nowTemplate); } catch (again) { console.warn('Could not put the Word template back:', again); }
			}
			return failure;
		}
	}

	/* ---- The window ---- */

	let host = null;
	let win = null;
	let dropDocument = null;

	const TITLE_ID = 'open-file-title';
	const ERROR_ID = 'open-file-error';
	const button = (act, label, kind = 'secondary', describedBy = '') => `<button type="button" class="btn btn-${kind}" data-act="${act}"${describedBy ? ` aria-describedby="${describedBy}"` : ''}>${act === 'scanner' || act === 'feedback' ? icon('plus') : ''}${escapeHtml(label)}</button>`;
	const newTabLink = (href, label, className) => `<a class="${className}" href="${escapeHtml(href)}" target="_blank" rel="noopener">${FettlePicker.newTabTextHTML(label, COPY.newTab, icon('external'))}</a>`;
	const banner = (message, kind = 'fail') => `<div class="banner is-${kind}" role="${kind === 'fail' ? 'alert' : 'status'}">${icon(kind)}<div class="banner-body">${FettlePicker.bannerTextHTML(message)}</div></div>`;

	const find = selector => (win ? win.dialog.querySelector(selector) : null);
	const isOpen = () => !!win;
	const practiceRetest = () => win?.from === 'retest' ? host.practiceRetest?.() : null;
	const practice = () => (typeof host.practice === 'function' ? host.practice() : null);
	const say = text => { const line = find('.open-file-status'); if (line) line.textContent = text; };

	function fromHTML(from) {
		const steps = COPY.steps[from];
		if (!steps) return '';
		const link = from === 'scanner' && host.scannerUrl ? newTabLink(host.scannerUrl, COPY.getScanner, 'open-file-link') : '';
		return `<div class="open-file-from">
			<h3 class="heading-md">${escapeHtml(COPY.fromHeading)}</h3>
			<ol>${steps.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol>${link}
		</div>`;
	}

	function boxHTML() {
		const practising = practice();
		const retest = practiceRetest();
		const folder = win.from === 'open' && !practising && typeof host.window.showDirectoryPicker === 'function' && host.teamFolderAvailable();
		const more = folder ? `<p id="open-file-folder-source" class="field-hint">${escapeHtml(COPY.folderSource)}</p>${button('folder', COPY.folder, 'secondary', 'open-file-folder-source')}` : win.from === 'style' && !practising ? button('make-style', COPY.makeStyle, 'ghost') : '';
		return `${retest ? '' : fromHTML(win.from)}
			<div class="open-file-drop${practising ? ' is-off' : ''}">
				<p class="open-file-drop-text">${escapeHtml(retest ? WorkbenchCopy.tutorial.retestExample.intro : practising ? COPY.practice : COPY.drop)}</p>
				${retest ? button('practice-baseline', WorkbenchCopy.tutorial.retestExample.choose, 'primary')
					: practising ? button('leave', practising.label, 'primary') : button('choose', COPY.choose, 'primary')}
			</div>
			<p class="field-error" id="${ERROR_ID}" role="alert"></p>
			${more ? `<div class="open-file-more">${more}</div>` : ''}
			<p class="open-file-stays">${escapeHtml(COPY.stays)}</p>`;
	}

	function showBox(message = '') {
		win.found = null;
		win.resumeAudit = null;
		find('.open-file-main').innerHTML = boxHTML();
		say('');
		if (!message) return;
		const choose = find('[data-act="choose"], [data-act="practice-baseline"]');
		find(`#${ERROR_ID}`).textContent = message;
		choose?.setAttribute('aria-describedby', ERROR_ID);
		choose?.focus();
	}

	/* `card` is { heading, info, name, line, notice, body, actions }, where each
	   action is { act, label } or { href, label } and the first is the main
	   one. `notice` and `body` are markup. */
	function showCard(card) {
		const heading = `<h3 class="heading-md" tabindex="-1">${escapeHtml(card.heading)}</h3>`;
		const drawn = card.actions.map(({ act, label, href, describedBy }, index) => {
			const kind = index === 0 ? 'primary' : act === 'another' ? 'ghost' : 'secondary';
			if (href) return newTabLink(href, label, `btn btn-${kind}`);
			const action = button(act, label, kind, describedBy);
			return act === 'sign' ? host.window.WorkbenchPackTrust.infoHTML('open-file-sign-note', 'signature', action) : action;
		}).join('');
		find('.open-file-main').innerHTML = `<div class="open-file-found">
			${card.info ? host.window.WorkbenchPackTrust.infoHTML('open-file-pack-note', card.info, heading) : heading}
			${card.name ? `<p class="open-file-name">${escapeHtml(card.name)}</p>` : ''}
			${card.line ? `<p>${escapeHtml(card.line)}</p>` : ''}
			<div class="open-file-notice">${card.notice || ''}</div>
			${card.body || ''}
			<div class="open-file-acts">${drawn}</div>
		</div>`;
		say('');
		find('.open-file-found h3').focus();
	}

	const ANOTHER = { act: 'another', label: COPY.another };
	const REPORT_SETUP = { act: 'report-setup', label: COPY.reportSetup };

	const countOf = list => (Array.isArray(list) ? list.length : 0);

	// Import review feedback offers the comments an audit file carries, since
	// opening the whole audit is not what was asked for there.
	function auditCard(found) {
		const effect = host.auditEffect?.();
		const body = effect ? `<p id="open-file-audit-effect">${escapeHtml(effect)}</p>` : '';
		const describedBy = effect ? 'open-file-audit-effect' : '';
		const openIt = { act: 'audit', label: COPY.openAudit, describedBy };
		const retest = { act: 'retest', label: COPY.retest, describedBy };
		const comments = win.from === 'feedback' ? countOf(found.document.reviewFeedback) : 0;
		if (comments) return { heading: COPY.audit, body, actions: [{ act: 'feedback', label: COPY.addComments(comments) }, openIt, ANOTHER] };
		return { heading: COPY.audit, body, actions: win.from === 'retest' ? [retest, openIt, ANOTHER] : [openIt, retest, ANOTHER] };
	}

	function scannerCard(found) {
		const answers = countOf(found.document.checklistAnswers);
		const label = found.count ? COPY.addFindings(found.count) : answers ? COPY.addAnswers(answers) : COPY.addScan;
		return { heading: COPY.scanner, line: COPY.scannerLine(found.count, countOf(found.document.samplePages)), actions: [{ act: 'scanner', label }, ANOTHER] };
	}

	function feedbackCard(found) {
		if (!found.count) return { heading: COPY.noFeedback, actions: [ANOTHER] };
		return { heading: COPY.feedback, actions: [{ act: 'feedback', label: COPY.addComments(found.count) }, ANOTHER] };
	}

	// What using a part does to what is there now.
	function partValue(line, setup, state) {
		if (state.off[line.part]) return COPY.setByPack;
		if (line.part === 'ai') return host.window.WorkbenchSetupFile.COPY.sendsTo(line.address);
		if (line.part === 'preferences' || state.held[line.part]) return COPY.replacesYours;
		const operations = line.part === 'checks' ? setup.parts.checks.operations : [];
		return operations.length && operations.every(operation => operation.op === 'add') ? COPY.adds(operations.length) : COPY.replacesNeutral;
	}

	function setupCard(found) {
		const { WorkbenchSetupFile: SetupFile, WorkbenchSettings: Settings, WorkbenchTeamBundle: Bundle } = host.window;
		const lines = SetupFile.summary(found.setup);
		const state = host.setupState();
		const alone = lines.length === 1 && lines[0].part === 'preferences';
		const rows = lines.map(line => Settings.tickRow({
			name: line.part === 'preferences' && !alone ? COPY.theirPreferences : line.label,
			value: partValue(line, found.setup, state),
			checked: line.ticked && !state.off[line.part],
			attrs: { 'data-part': line.part, disabled: !!state.off[line.part] },
		})).join('');
		const actions = lines.some(line => !state.off[line.part]) ? [{ act: 'setup', label: alone ? COPY.useSetup : COPY.useParts }] : [];
		if (found.format === Bundle.BUNDLE_FORMAT && host.hasTeam()) actions.push({ act: 'sign', label: COPY.sign });
		if (found.format === 'fettle-ai-organisation' && host.hasTeam()) actions.push({ act: 'team-ai', label: host.window.WorkbenchTeamPack.COPY.aiRow });
		return {
			heading: COPY.setup,
			info: lines.some(line => state.off[line.part]) ? 'locked' : '',
			body: `<div class="settings-card-rows" role="group" aria-label="${escapeHtml(COPY.setupParts)}">${rows}</div>`,
			actions: [...actions, ANOTHER],
		};
	}

	function signedPackCard(found) {
		const { WorkbenchTeamBundle: Bundle, WorkbenchPackTrust: Trust, WorkbenchSetupFile: Setup } = host.window;
		const envelope = Bundle.readEnvelope(found.bytes || JSON.stringify(found.document));
		const bundle = envelope.ok ? Bundle.readBundleBytes(envelope.bytes) : null;
		const address = bundle?.ok ? Bundle.aiServiceHost(bundle.bundle.aiOrganisation) : '';
		const lines = [envelope.ok ? Trust.COPY.saysFrom(envelope.envelope.publisher) : '', address ? Setup.COPY.sendsTo(address) : ''];
		return {
			heading: COPY.pack,
			info: 'organisation',
			body: lines.filter(Boolean).map(line => `<p>${escapeHtml(line)}</p>`).join('') + '<div class="open-file-code"></div>',
			actions: [{ act: 'pack', label: COPY.usePack }, ANOTHER],
		};
	}

	const CARDS = {
		audit: auditCard,
		scannerExport: scannerCard,
		wordComments: found => ({ heading: COPY.wordComments, actions: [{ act: 'feedback', label: COPY.addComments(found.count) }, REPORT_SETUP, ANOTHER] }),
		wordReport: () => ({ heading: COPY.wordReport, actions: [ANOTHER, REPORT_SETUP] }),
		feedback: feedbackCard,
		setup: setupCard,
		signedPack: signedPackCard,
		lockedPack: () => ({ heading: COPY.locked, info: 'passphrase', actions: host.passphrasePage ? [{ label: COPY.howToOpen, href: host.passphrasePage }, ANOTHER] : [ANOTHER] }),
		packKey: () => ({ heading: COPY.packKey, info: 'privateKey', line: COPY.keepPrivate, actions: [ANOTHER] }),
		publisherKeys: () => ({ heading: COPY.publisherKeys, info: 'publisherKey', actions: [{ act: 'another', label: COPY.choosePack }] }),
	};

	function cardFor(found) {
		if (!REPORT_SOURCES.includes(found.kind)) return CARDS[found.kind](found);
		return { heading: found.kind === 'wordTemplate' ? COPY.wordTemplate : COPY.source, actions: [REPORT_SETUP, ANOTHER] };
	}

	/* ---- Reading ---- */

	const refused = message => ({ ok: false, message });

	// An answer that arrives after the window has closed, or after another
	// file was chosen, is dropped.
	async function whileCurrent(work, use) {
		const mine = win;
		const turn = ++mine.turn;
		const isCurrent = () => win === mine && mine.turn === turn;
		const result = await work(isCurrent);
		if (isCurrent()) use(result);
	}

	async function identify(files) {
		const { WorkbenchFileKind: FileKind, WorkbenchSetupFile: SetupFile, WorkbenchKeyCheck: KeyCheck } = host.window;
		const found = [];
		for (const file of files) found.push(Object.assign({}, await FileKind.identify(file), { file }));
		if (found.length === 1) {
			const [only] = found;
			if (!only.ok || only.kind !== 'setup') return only;
			const read = await KeyCheck.settle(() => SetupFile.read(only.document, { view: host.window }), only.name);
			if (!read.ok) return read;
			return Object.assign(only, { setup: read.setup, leftOut: read.skipped.length + read.refusedKeys.length });
		}
		const pack = found.find(item => item.kind === 'signedPack');
		const keys = found.find(item => item.kind === 'publisherKeys');
		return found.length === 2 && pack && keys ? Object.assign(pack, { keyFile: JSON.stringify(keys.document) }) : refused(COPY.oneFile);
	}

	async function loaded(read) {
		try {
			await host.load();
		} catch (error) {
			console.warn(error);
			return refused(host.notLoadedMessage);
		}
		try {
			return await read();
		} catch (error) {
			console.warn('Could not read the file:', error);
			return refused(COPY.notRead);
		}
	}

	async function openFiles(files) {
		if (!win || win.busy || !files.length || practice()) return;
		showBox();
		say(COPY.reading);
		await whileCurrent(() => loaded(() => identify(files)), found => {
			if (!found.ok) { showBox(found.message); return; }
			// A key file opened first waits for its pack.
			if (found.kind === 'signedPack' && !found.keyFile) found.keyFile = win.keyFile;
			win.keyFile = found.kind === 'publisherKeys' ? JSON.stringify(found.document) : null;
			show(found);
		});
	}

	function show(found) {
		win.found = found;
		showCard(Object.assign({ name: host.window.WorkbenchKeyCheck.inName(found.name || '') ? COPY.nameHidden : found.name }, cardFor(found)));
	}

	/* ---- Doing what a card offers ---- */

	function setBusy(busy) {
		win.busy = busy;
		win.dialog.toggleAttribute('data-file-applying', busy);
		const closeButton = find('[data-act="close"]');
		if (busy) closeButton.setAttribute('aria-disabled', 'true');
		else closeButton.removeAttribute('aria-disabled');
		win.dialog.querySelectorAll('.open-file-main :is(button, input)').forEach(control => {
			if (control.matches('input')) { if (busy) control.dataset.was = String(control.disabled); control.disabled = busy || control.dataset.was === 'true'; }
			else if (busy) control.setAttribute('aria-disabled', 'true');
			else control.removeAttribute('aria-disabled');
		});
		say(busy ? COPY.working : '');
	}

	const refuse = message => { const line = find('.open-file-notice'); if (line) line.innerHTML = banner(message); };

	// `work` resolves as a route does, or to { redraw } to show another card.
	async function run(work, found = win?.found, { preserveNotice = false } = {}) {
		const mine = win;
		if (!mine || mine.busy || mine.found !== found) return;
		const pressed = mine.doc.activeElement;
		const notice = find('.open-file-notice');
		if (notice && !preserveNotice) notice.innerHTML = '';
		setBusy(true);
		let done = false;
		try {
			done = await work();
		} catch (error) {
			console.warn('Could not open the file:', error);
			if (win === mine) refuse(COPY.failed);
		}
		if (win === mine) {
			setBusy(false);
			if (done && done.redraw) { done.redraw(); return; }
			if (done) close({ restoreFocus: false });
			else if (pressed && mine.dialog.contains(pressed)) pressed.focus();
		}
		if (typeof done === 'function') done();
	}

	async function useSetup() {
		const { found } = win;
		const boxes = Array.from(win.dialog.querySelectorAll('[data-part]'));
		const parts = boxes.filter(box => box.checked && box.dataset.was !== 'true').map(box => box.dataset.part);
		if (!parts.length) { refuse(COPY.noneTicked); return false; }
		const env = host.setupEnv();
		const result = await host.window.WorkbenchSetupFile.apply(found.setup, parts, env);
		if (!result.ok) { refuse(result.message); return false; }
		host.setupUsed({
			parts: result.parts,
			connectionChanged: result.replaced.connection,
			keyRemoved: result.keyRemoved,
			leftOut: result.parts.includes('preferences') ? found.leftOut : 0,
			replaced: result.replaced,
		});
		return true;
	}

	const packInUse = () => {
		const TeamPack = host.window.WorkbenchTeamPack;
		const stored = TeamPack.storedProvenance(TeamPack.sessionArea(host.window));
		return stored ? stored.record : null;
	};

	async function applyPack(packHost, found, confirmCode) {
		const env = host.setupEnv();
		const before = await takeCopy(host.window, env);
		const bytes = found.bytes || new TextEncoder().encode(JSON.stringify(found.document));
		if (found.folderOffer) {
			const current = await readPackFolder(found.folder, found.folderOffer);
			if (!current.ok || current.bytes.length !== bytes.length || !current.bytes.every((byte, index) => byte === bytes[index])) {
				return { ok: false, code: 'folder-changed' };
			}
			if (!found.chosenKey) found.keyFile = current.keyFile;
		}
		const outcome = await host.window.WorkbenchTeamPack.loadForHost(packHost, bytes, found.keyFile, { ...found.source, confirmCode });
		if (!outcome.ok) return outcome;
		if (found.folder) {
			try { await packHost.setPackFolderHandle(found.folder); } catch (error) { console.warn('Could not remember the pack folder:', error); }
		}
		host.packUsed({ replaced: await whatReplaced(host.window, env, before) });
		return outcome;
	}

	async function usePack() {
		const { WorkbenchTeamPack: TeamPack, WorkbenchPackTrust: Trust } = host.window;
		const mine = win;
		const { found, dialog } = mine;
		const packHost = host.packHost();
		const blocked = TeamPack.loadBlocked(packHost);
		if (blocked) { if (blocked === 'host-supplies') refuse(TeamPack.COPY.hostSupplies); return false; }
		const slot = find('.open-file-code');
		const actions = find('.open-file-acts');
		const ask = Trust.askIn(slot);
		const closeButton = find('[data-act="close"]');
		const confirmCode = details => {
			actions.hidden = true;
			say('');
			const warning = details.question === 'unverified-key';
			if (warning) {
				mine.canClose = true;
				dialog.removeAttribute('data-file-applying');
				closeButton.removeAttribute('aria-disabled');
				dialog.addEventListener('modal-closed', ask.decline, { once: true });
			}
			const question = ask(details);
			return question.finally(() => {
				actions.hidden = false;
				if (!warning) return;
				mine.canClose = false;
				dialog.removeEventListener('modal-closed', ask.decline);
				if (win === mine) {
					dialog.setAttribute('data-file-applying', '');
					closeButton.setAttribute('aria-disabled', 'true');
				}
			});
		};
		slot.replaceChildren();
		const outcome = await applyPack(packHost, found, confirmCode);
		if (win !== mine) return false;
		if (outcome.code === 'folder-changed') return { redraw: () => showBox(TeamPack.COPY.folderChanged) };
		if (!outcome.ok && !['code-declined', 'different-key', 'unverified-key-declined'].includes(outcome.code)) {
			slot.replaceChildren();
			packRefused(outcome);
		}
		if (outcome.code === 'unverified-key-declined') {
			find('[data-act="keys"]')?.remove();
			return { redraw: () => slot.querySelector('.pack-trust-heading')?.focus() };
		}
		return outcome.ok;
	}

	function packRefused(outcome) {
		refuse(host.window.WorkbenchTeamPack.loadFailureMessage(outcome, { again: COPY.usePack }));
		const otherKeys = outcome.keyRoute !== 'publisher'
			&& (KEY_FILE_CODES.includes(outcome.code) || (outcome.code === 'key-not-listed' && outcome.keyRoute === 'chosen'));
		const choose = find('[data-act="keys"]');
		if (otherKeys && !choose) find('.open-file-acts')?.insertAdjacentHTML('beforeend', button('keys', COPY.chooseKeys));
		if (!otherKeys) choose?.remove();
	}

	// `handle` is the folder just chosen. The newest pack in it is the one
	// opened, from the publisher in use where there is one.
	async function readPackFolder(handle, expectedOffer) {
		const { WorkbenchPackFolder: Folder, WorkbenchTeamBundle: Bundle } = host.window;
		const read = await Folder.readFolder(handle);
		if (!read.ok) return refused(COPY.folderFailed);
		const inUse = packInUse();
		const seen = Folder.survey(read.files, inUse ? { publisher: inUse.publisher, revision: expectedOffer ? inUse.revision : 0 } : null);
		if (expectedOffer && (seen.state !== 'offer' || ['fileName', 'publisher', 'revision'].some(key => seen.offer[key] !== expectedOffer[key]))) {
			return refused(host.window.WorkbenchTeamPack.COPY.folderChanged);
		}
		if (seen.state === 'empty') return refused(COPY.folderEmpty);
		if (seen.state === 'mixed-signers') return refused(COPY.folderMixed);
		if (seen.state !== 'offer') return refused(COPY.folderOther(inUse.publisher));
		const { fileName, publisher, revision } = seen.offer;
		const { text } = read.files.find(file => file.name === fileName);
		const envelope = Bundle.readEnvelope(text);
		if (!envelope.ok) return refused(host.window.WorkbenchTeamPack.loadFailureMessage(envelope));
		return {
			ok: true, kind: 'signedPack', name: fileName, document: envelope.envelope, bytes: new TextEncoder().encode(text),
			keyFile: Folder.keyFileIn(read.files), folder: handle, folderOffer: expectedOffer, source: { source: Folder.SOURCE, expected: { publisher, revision } },
		};
	}

	async function openFolder() {
		await whileCurrent(async isCurrent => {
			let handle;
			try {
				// Asked for before anything is awaited: the browser shows its
				// picker only while it still counts the press.
				handle = await host.window.showDirectoryPicker({ id: 'fettle-packs', mode: 'read' });
			} catch (error) {
				return error && error.name === 'AbortError' ? null : refused(COPY.folderFailed);
			}
			if (!isCurrent()) return null;
			showBox();
			say(COPY.reading);
			return loaded(() => readPackFolder(handle));
		}, found => {
			if (found && found.ok) show(found);
			else if (found) showBox(found.message);
		});
	}

	async function readKeys(file) {
		const read = await host.window.WorkbenchFileKind.identify(file);
		if (read.kind !== 'publisherKeys') { refuse(COPY.notKeys); return false; }
		win.found.keyFile = JSON.stringify(read.document);
		win.found.chosenKey = true;
		find('[data-act="keys"]')?.remove();
		find('[data-act="pack"]')?.focus();
		return usePack();
	}

	function pick(what) {
		const input = find('.open-file-input');
		input.dataset.for = what;
		input.multiple = what === 'file';
		input.click();
	}

	// Closes this window and hands over to another.
	function handOver(next) {
		const { found, returnFocus } = win;
		close({ restoreFocus: false });
		next(returnFocus, found);
	}

	function applyAudit(route, found, withoutUndo = false) {
		return run(async () => {
			const result = await host.routes[route](found.document, found.name, withoutUndo);
			if (!result?.needsBackup) return result;
			return { redraw: () => {
				win.resumeAudit = () => applyAudit(route, found, true);
				showCard({
					heading: cardFor(found).heading, name: found.name,
					notice: banner(COPY.noAuditUndo),
					actions: [{ act: 'backup-audit', label: host.backupLabel }, { act: 'continue-without-undo', label: COPY.continueWithoutUndo }, ANOTHER],
				});
			} };
		}, found);
	}

	function readPracticeBaseline() {
		const sample = practiceRetest();
		if (!practice() || !sample) return;
		const copy = WorkbenchCopy.tutorial.retestExample;
		const file = { name: sample.file, bytes: new TextEncoder().encode(JSON.stringify(sample.baseline)) };
		say(COPY.reading);
		whileCurrent(() => loaded(() => identify([file])), found => {
			if (!found.ok || found.kind !== 'audit') { showBox(copy.notOpened); return; }
			win.found = found;
			showCard({
				heading: COPY.audit,
				name: found.name,
				line: copy.recognised,
				actions: [{ act: 'practice-compare', label: COPY.retest }],
			});
		});
	}

	function comparePracticeBaseline() {
		const sample = practiceRetest();
		if (!practice() || !sample || win.found?.kind !== 'audit') return;
		const comparison = sample.compare(win.found.document);
		const copy = WorkbenchCopy.retestDelta;
		const body = Object.entries(copy.statuses).map(([status, label]) =>
			`<li><strong>${escapeHtml(label)}</strong> ${escapeHtml(comparison[status].map(issue => issue.title).join(' '))}</li>`
		).join('');
		showCard({
			heading: copy.heading,
			line: WorkbenchCopy.tutorial.retestExample.outcome,
			body: `<ul>${body}</ul>`,
			actions: [{ act: 'close', label: COPY.close }],
		});
	}

	const ACTIONS = {
		'practice-baseline': readPracticeBaseline,
		'practice-compare': comparePracticeBaseline,
		close: () => close(),
		choose: () => pick('file'),
		another: () => pick('file'),
		keys: () => pick('keys'),
		folder: openFolder,
		leave: () => { const { leave } = practice(); handOver(leave); },
		'make-style': () => handOver(returnFocus => host.openReportSetup(returnFocus)),
		audit: () => applyAudit('audit', win.found),
		retest: () => applyAudit('retest', win.found),
		scanner: () => applyAudit('scanner', win.found),
		'backup-audit': () => {
			run(async () => {
				let message = '';
				await host.backup(text => { message = text; });
				return { redraw: () => say(message) };
			}, win.found, { preserveNotice: true });
		},
		'continue-without-undo': () => win.resumeAudit?.(),
		feedback: () => run(() => host.routes.feedback(win.found.comments || win.found.document.reviewFeedback)),
		setup: () => run(useSetup),
		sign: () => handOver((returnFocus, found) => host.openTeamPage(returnFocus, { bundle: JSON.stringify(found.document) })),
		'team-ai': () => handOver((returnFocus, found) => host.openTeamPage(returnFocus, { ai: found.setup.parts.ai })),
		pack: () => run(usePack),
		'report-setup': () => handOver((returnFocus, found) => host.openReportSetup(returnFocus, found.file)),
	};

	/* ---- Dropping a file ---- */

	const carriesFiles = event => !!event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files');

	function setActive(active) {
		const drop = find('.open-file-drop:not(.is-off)');
		if (!drop || drop.classList.contains('is-active') === active) return;
		drop.classList.toggle('is-active', active);
		drop.querySelector('.open-file-drop-text').textContent = active ? COPY.dropActive : COPY.drop;
	}

	// Whether a file over `target` is for this window, or for the page with
	// nothing in front of it. A text field on the page is left out, so a file
	// let go over an answer opens nothing.
	function wanted(target) {
		if (win) return win.dialog.contains(target) && !win.busy && !practice() && host.activeModal() === win.dialog;
		return !host.activeModal() && !(target && target.closest && target.closest('input, textarea, select, [contenteditable]'));
	}

	function onDrag(event) {
		// A field or a window that takes files of its own has answered already.
		if (!carriesFiles(event) || event.defaultPrevented) return;
		const take = wanted(event.target);
		// The browser leaves the page for a file that nothing takes.
		event.preventDefault();
		event.dataTransfer.dropEffect = take ? 'copy' : 'none';
		setActive(take && event.type !== 'drop');
		if (!take || event.type !== 'drop') return;
		const files = Array.from(event.dataTransfer.files || []);
		if (!files.length) return;
		if (win) openFiles(files);
		else open({ from: 'open', files });
	}

	/* ---- Opening and closing ---- */

	function close(options = {}) {
		if (win && (!win.busy || win.canClose)) host.closeModal(win.dialog, { remove: true, ...options });
	}

	function open({ from = 'open', returnFocus = null, files = null, folder = null } = {}) {
		if (!host || win?.busy) return;
		if (win) close({ restoreFocus: false });
		const doc = host.document;
		const dialog = doc.createElement('dialog');
		dialog.className = 'modal-overlay message-dialog open-file-dialog';
		dialog.dataset.removeOnClose = 'true';
		dialog.setAttribute('role', 'dialog');
		dialog.setAttribute('aria-modal', 'true');
		dialog.setAttribute('aria-labelledby', TITLE_ID);
		dialog.innerHTML = `<div class="modal">
			<div class="modal-title-row">
				<h2 class="heading-lg" id="${TITLE_ID}">${escapeHtml(COPY.titles[from])}</h2>
				<button type="button" class="icon-btn modal-close-btn" data-act="close" aria-label="${escapeHtml(COPY.close)}">${icon('cross')}</button>
			</div>
			<div class="open-file-main"></div>
			<p class="status-line open-file-status" role="status"></p>
			<input type="file" class="visually-hidden open-file-input" tabindex="-1" aria-hidden="true" multiple>
		</div>`;
		const mine = { doc, dialog, from, returnFocus, found: null, keyFile: null, busy: false, turn: 0 };
		win = mine;
		dialog.addEventListener('click', event => {
			const control = event.target.closest('[data-act]');
			if (!control || win !== mine || (mine.busy && !(mine.canClose && control.dataset.act === 'close'))) return;
			ACTIONS[control.dataset.act]?.();
		});
		dialog.querySelector('.open-file-input').addEventListener('change', event => {
			const input = event.target;
			const chosen = Array.from(input.files || []);
			input.value = '';
			if (!chosen.length || win !== mine) return;
			if (input.dataset.for === 'keys' && mine.found) run(() => readKeys(chosen[0]), mine.found);
			else openFiles(chosen);
		});
		dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
		dialog.addEventListener('dragleave', event => { if (!event.relatedTarget || !dialog.contains(event.relatedTarget)) setActive(false); });
		dialog.addEventListener('modal-closed', () => { if (win === mine) win = null; });
		showBox();
		doc.body.appendChild(dialog);
		host.openModal(dialog, '.open-file-main .btn', { returnFocus });
		if (files) openFiles(files);
		else if (folder && !practice()) {
			say(COPY.reading);
			whileCurrent(() => loaded(() => readPackFolder(folder.handle, folder.offer)), found => {
				if (found.ok) show(found);
				else showBox(found.message);
			});
		}
	}

	function start(lent) {
		host = lent;
		if (dropDocument === lent.document) return;
		dropDocument = lent.document;
		['dragenter', 'dragover', 'drop'].forEach(type => dropDocument.addEventListener(type, onDrag));
	}

	return Object.freeze({ COPY, start, open, close, isOpen, takeCopy, whatReplaced, currentValues, putBack });
}));
