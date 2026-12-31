/* Auditpad Workbench – choose how you audit, add files and check a sample
   report beside the questions the files leave.

   `open(host)` shows the setup in the full-screen pack dialog and resolves to
   its overlay, or to null where this page can't run it. The host gives:

   - window, openModal, closeModal, returnFocus, templateStore,
     refuseWhilePractising, hostSuppliesDocuments, fettleVersion and the rest
     of what workbench-team-pack.js loads a pack with;
   - setupDraft: { get, set, remove } for the part-finished setup. `set`
     resolves to false where the browser could not keep it;
   - sampleAudit(): the invented audit the sample report is made from;
   - openAudit(): { hasContent, canAdd } for the audit open behind the dialog;
   - useFormat(id): puts the open audit in a report format saved here;
   - startAudit(), reload(): leave the dialog once a setup is saved;
   - openTeamPack({ reload }): opens Settings › Team;
   - ai, where the page has AI features: { icon, status(feature),
     turnOn(feature), runs(), mayReceiveClientMaterial(),
     contextFields(feature), complete(request, signal),
     openSettings(onClose) }, `feature` being an id from WorkbenchSetupAi and
     a request naming its own. `status` is 'ready', 'off' where a model is
     connected with this feature switched off, 'none' where no model is, or ''
     where the organisation does not offer it. `runs` is the service class.

   A saved setup reaches the page only when it loads again, so every way out
   after saving ends in a reload.

   The sample report is composed by FettleReportDocument, as the Word report
   is, so the two can't disagree.

   An AI model is asked only when the person asks, and only about the
   questions the files leave open. It never replaces an answer the person
   gave, and an answer it gave stays marked until they keep or change it. A
   recording of an audit only helps it answer, so one is of no use where the
   page offers no AI or nothing is there to draft a format from.

   UMD: browser global `WorkbenchReportSetupUi`. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-report-setup.js'), require('./workbench-pack-wizard.js'), require('./workbench-team-pack.js'),
			require('./workbench-generate.js'), require('./workbench-copy.js'), require('./report-document.js'), require('./report-exports.js'),
			require('./workbench-setup-choices.js'), require('./workbench-setup-recording.js'), require('./workbench-key-check.js'));
	} else {
		root.WorkbenchReportSetupUi = factory(root.WorkbenchReportSetup, root.WorkbenchPackWizard, root.WorkbenchTeamPack,
			root.WorkbenchGenerate, root.WorkbenchCopy, root.FettleReportDocument, root.FettleReportExports,
			root.WorkbenchSetupChoices, root.WorkbenchSetupRecording, root.WorkbenchKeyCheck);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Setup, Wizard, TeamPack, Generate, WorkbenchCopy, ReportDocument, ReportExports, Choices, Recording, KeyCheck) {
	'use strict';

	if (!Setup || !Wizard || !TeamPack || !Generate || !WorkbenchCopy || !ReportDocument || !ReportExports || !Choices || !Recording || !KeyCheck) {
		throw new Error('workbench-report-setup-ui.js needs the report setup, pack writer, team pack, generate, copy, report document, report exports, setup choices, setup recording and key check scripts loaded first');
	}

	const COPY = WorkbenchCopy.reportSetup;
	const useSetupParts = parts => `To use ${parts.join(' and ')}, choose Open a file from Tools.`;
	const WORD_FILE = /\.(?:docx|dotx)$/i;
	const ACCEPT = '.docx,.dotx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.wordprocessingml.template,.json,.html,.htm,.csv,.tsv,.md,.txt,.webm,.mp4,.m4v,.mov,.ogv,.vtt,.srt';
	// Below this width the question sits under the sample report.
	const NARROW = '(max-width: 63.99rem)';
	const PASSAGES_SHOWN = 2;
	// A passage over the longest is cut to about its start, in characters and
	// in lines, so the answers under it stay in reach.
	const PASSAGE_LONGEST = 360;
	const PASSAGE_START = 240;
	const PASSAGE_LINES = 6;
	const OPEN_PARTS_SHOWN = 4;
	const TYPING_PAUSE = 250;

	const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
	const sameBytes = (a, b) => !!a && !!b && a.length === b.length && a.every((byte, index) => byte === b[index]);

	/* What an answer is called in a question asked for `reason`. */
	function choiceLabel(reason, choice) {
		if (choice === 'fixed') return COPY.fixedFor[reason] || COPY.choices.fixed;
		if (has(COPY.choices, choice)) return COPY.choices[choice];
		const [, kind, id] = /^(\w+):(.+)$/.exec(choice) || [];
		if (kind === 'value') {
			const position = /^(\w+)\.position$/.exec(id);
			return COPY.printValue(position ? COPY.positionOf(COPY.sources[position[1]]) : COPY.values[id]);
		}
		if (kind === 'block') return COPY.printBlock(COPY.blocks[id]);
		if (kind === 'image') return COPY.printImage(COPY.images[id]);
		if (kind === 'repeat') return COPY.repeatFor(COPY.sources[id]);
		return choice;
	}

	// A passage as its document reads, with the details Auditpad fills in named.
	const passage = text => String(text)
		.replace(/\{\{|\}\}|\{([\w.]+)\}/g, (found, id) => (id ? `[${has(COPY.values, id) ? COPY.values[id] : COPY.clientName}]` : found[0]));

	// A passage in two: what shows at first, and the rest, '' for a short one.
	function startOf(text) {
		const lines = text.split('\n');
		const top = lines.length > PASSAGE_LINES + 2 ? lines.slice(0, PASSAGE_LINES).join('\n') : text;
		const [cut] = top.length <= PASSAGE_LONGEST ? [top]
			: new RegExp(`^[^]{1,${PASSAGE_START}}(?=\\s)`, 'u').exec(top) || new RegExp(`^[^]{1,${PASSAGE_START}}`, 'u').exec(top);
		return [cut, text.slice(cut.length)];
	}

	const partName = question => {
		const at = question.items[0] ? question.items[0].at : [];
		return at.length ? passage(at[at.length - 1]) : COPY.check.wholeReport;
	};

	function toBase64(view, bytes) {
		let binary = '';
		for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
		return view.btoa(binary);
	}

	async function open(host) {
		const view = host.window;
		const doc = view.document;
		const engine = Generate.documentEngine(view);
		const content = view.FettleReportContent;
		if (!engine || !content) return null;
		const contract = JSON.parse(content.rawJson);
		const storage = (() => { try { return view.localStorage; } catch (_) { return null; } })();

		const inUse = Wizard.packInUse(TeamPack.sessionArea(view));
		const trust = view.WorkbenchPackTrust;
		const packInUse = !!(inUse || host.packInUse);
		let askingTeam = !trust.workingWith(storage);
		const withTeam = () => packInUse || host.hasTeam();
		let firstFile = host.initialFile || null;
		// A pack opened with a passphrase leaves its formats in the session,
		// which are used ahead of any saved here.
		const fromSession = view.FettleReportKitDocumentsFromSession === true && view.FettleLocalSetupUnsigned !== true;
		let held = inUse ? COPY.held.pack(inUse.name) : host.hostSuppliesDocuments() || fromSession ? COPY.held.deployment : '';

		// Revision answers are kept apart from the personal draft.
		let revising = false;
		// The setup the files and answers go over, where it came from, and the
		// settings already chosen on this device.
		let base = null;
		let origin = 'new';
		let chosen = [];
		function startFrom() {
			const kept = revising ? null : Wizard.fromLocalSetup(storage);
			origin = revising ? 'pack' : kept ? 'saved' : 'new';
			base = revising ? Wizard.fromPackInUse(TeamPack.sessionArea(view))
				: kept || Object.assign(Wizard.fromBlank(), { workflow: Wizard.readWorkflowFromStorage(storage) });
			chosen = storage ? Choices.chosenIn(storage) : [];
		}
		if (!held) startFrom();
		// The setup with the added files over it, worked out once for each set.
		let merged = {};
		function taken() {
			if (merged.files !== state.files || merged.base !== base) {
				merged = Object.assign({ files: state.files, base }, Choices.withFiles(base, Setup.others(state), content));
			}
			return merged;
		}

		const [stored, keptTemplate] = await Promise.all([
			held ? null : host.setupDraft.get(),
			host.templateStore ? host.templateStore.get() : null,
		]);
		// A file's name can hold a key too, so the draft keeps other words for it.
		const nameToShow = name => (KeyCheck.inName(name) ? COPY.upload.nameHidden : name);
		const refusedFor = key => (key ? { error: 'key', where: KeyCheck.place(key), guess: key.sure ? null : key } : null);
		const refusedName = name => {
			const key = KeyCheck.inName(name);
			return key ? { error: 'keyName', guess: key.sure ? null : key } : null;
		};
		// The file with the person asked about anything that may be a key.
		const askedAbout = async (run, name) => {
			const read = await KeyCheck.settle(run, name);
			if (!read || !('guess' in read)) return read;
			const { guess, ...rest } = read;
			return rest;
		};
		const keyInText = text => refusedFor(KeyCheck.inText(text));
		// Reading a transcript drops its times and markup, so its lines no longer count from the file's own.
		const keyInTranscript = heard => {
			const key = KeyCheck.inText([...heard.speakers, ...heard.passages.map(passage => passage.text)].join('\n'));
			return key ? { error: 'key', where: COPY.upload.inSpeech, guess: key.sure ? null : Object.assign({}, key, { words: COPY.upload.inSpeech }) } : null;
		};
		// A draft can be older than the check its files would meet today.
		function keyInKeptFile(file) {
			const found = refusedName(file.name) || (file.text && keyInText(file.text)) || (file.stills && keyInTranscript(file));
			if (found || !file.bytes) return found;
			try {
				return refusedFor(KeyCheck.inZip(file.bytes, engine.libraries));
			} catch (_) {
				return { error: 'unreadable' };
			}
		}
		const resumed = Setup.fromRecord(stored);
		let state = resumed || Setup.create();
		let hasDraft = !!stored;
		let unreadableDraft = !!stored && !resumed;
		let keyDropped = false;
		if (resumed) {
			const files = [];
			for (const file of state.files) {
				const key = await askedAbout(() => keyInKeptFile(file), file.name);
				const checked = !key && file.document ? await askedAbout(() => Choices.readSetup(file.document, view), file.name) : null;
				if (key || (checked && checked.error === 'key')) files.push({ id: file.id, name: nameToShow(file.name), kind: file.kind, ...(key || checked) });
				else if (checked) files.push(checked.error ? { id: file.id, name: file.name, kind: file.kind, error: 'redrop' } : Object.assign({}, file, checked));
				else files.push(file);
			}
			keyDropped = files.some((file, index) => /^(?:key|unreadable)/.test(file.error) && file !== state.files[index]);
			state = Object.assign({}, state, { files });
			if (keyDropped || Setup.needsFileAgain(state)) state = Setup.withStep(state, 'upload');
		}
		// The drafted format and its sample page, or null where they failed.
		let made = null;
		let page = null;
		// The settled setup behind the sample, and its settings.
		let choices = null;
		// The question on screen, kept while an answer takes it out of the draft.
		let asked = null;
		// The id of the setting on screen, where no question is.
		let choosing = null;
		let reviewing = false;
		let editing = null;
		let reading = false;
		// Set where the person stops a long video from being read.
		let stopped = false;
		let saving = false;
		// What the last save put in place: { id, template, kept, gaps, from },
		// with `from` the setup it was made from.
		let finished = null;
		let applied = false;
		let pendingAuditFormat = false;
		let maker = null;
		let leaving = false;
		let notKept = false;
		const typed = new Map();
		// The person's tick to ask a model once the sample is made, and how
		// that request stands: { status, controller, message }, with status
		// 'idle', 'working', 'failed' or 'done'.
		let wantsHelp = false;
		let help = { status: 'idle' };
		// Suggestions that came back while a heading was being edited.
		let arrived = null;
		// Takes in typing that is still waiting out its pause.
		let flush = () => {};

		const h = (tag, attrs, children) => Generate.el(doc, tag, attrs, [].concat(children == null ? [] : children)
			.filter(Boolean).map(child => (typeof child === 'string' ? doc.createTextNode(child) : child)));
		const button = (act, text, kind, attrs) => h('button', Object.assign({ type: 'button', className: kind === 'ghost' ? 'pw-link' : `btn btn-${kind || 'secondary'}`, 'data-act': act, text }, attrs));
		function addButton() {
			const add = button('choose', COPY.upload.add);
			add.insertAdjacentHTML('afterbegin', view.WorkbenchUtils.icon('plus'));
			return add;
		}

		const overlay = h('dialog', { className: 'modal-overlay report-setup-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': COPY.label });
		overlay.dataset.removeOnClose = 'true';
		const closeButton = button('close', COPY.close);
		const bar = h('div', { className: 'pw-bar' }, [h('div', { className: 'pw-brand' }, [h('p', { text: COPY.appName })]), closeButton]);
		const main = h('div', { className: 'rs-main' });
		const status = h('p', { className: 'visually-hidden', role: 'status', 'aria-live': 'polite' });
		overlay.appendChild(h('div', { className: 'pw-shell' }, [bar, main]));
		overlay.appendChild(status);
		const say = message => { status.textContent = ''; status.textContent = message; };
		const find = selector => main.querySelector(selector);
		const focusOn = (target, options) => { if (target) target.focus(options); };
		const asks = question => (COPY.reasons[question.reason] || COPY.reasons.varies).ask;
		const byAi = question => !!question.answer && question.answer.by === 'ai';
		const narrow = () => !!(view.matchMedia && view.matchMedia(NARROW).matches);

		// ---- keeping the part-finished setup ----

		const asSaved = () => !!finished && ['files', 'answers', 'split', 'headings', 'settings', 'own'].every(key => state[key] === finished.from[key]);
		// What to store, or null for nothing. A finished setup with questions
		// left opens again at them; with none left nothing needs the files.
		function record() {
			if (revising || !(state.files.length || state.own) || (asSaved() && made && !openCount())) return null;
			return Setup.toRecord(state.step === 'finish' ? Setup.withStep(state, 'check') : state);
		}

		// One write at a time, and only the latest state waits behind it.
		let writing = null;
		let waiting = false;
		function keep() {
			if (held || revising) return Promise.resolve(true);
			waiting = true;
			if (!writing) {
				writing = Promise.resolve().then(async () => {
					while (waiting) {
						waiting = false;
						const next = record();
						let kept = true;
						try {
							if (next) kept = await host.setupDraft.set(next) === true;
							else if (hasDraft && !unreadableDraft) kept = await host.setupDraft.remove() === true;
						} catch (_) { kept = false; }
						if (kept && (next || !unreadableDraft)) {
							hasDraft = !!next;
							unreadableDraft = false;
							find('.rs-draft-unreadable')?.remove();
						}
						if (notKept === !kept) continue;
						notKept = !kept;
						const note = find('.rs-not-kept');
						if (note) note.hidden = !notKept;
						if (notKept) say(COPY.upload.notKept);
					}
					writing = null;
					return !notKept;
				});
			}
			return writing;
		}
		const notKeptNote = () => {
			const note = h('p', { className: 'pw-callout rs-not-kept', role: 'note', text: COPY.upload.notKept });
			note.hidden = !notKept;
			return note;
		};

		// ---- closing ----

		const discard = message => host.confirm({
			heading: COPY.discard.heading, message, confirmLabel: COPY.discard.confirm,
			cancelLabel: COPY.discard.stay, danger: true, initialAction: 'cancel',
		});

		function unsavedInput() {
			if (askingTeam && teamChoice !== initialTeamChoice) return COPY.discard.teamChoice;
			const heading = editing && find('#rs-heading');
			if (heading && heading.value !== made.headings.find(entry => entry.key === editing).heading) return COPY.discard.headingEdit;
			if (!askingTeam && state.step === 'check' && choosing && find('.rs-question fieldset') && chosenHere().error) return COPY.discard.setting;
			return '';
		}

		async function leave(then, shared = false) {
			if (leaving) return;
			if (saving) { say(COPY.finish.saving); return; }
			if (maker?.getAttribute('aria-busy') === 'true') { say(COPY.discard.wait); return; }
			leaving = true;
			try {
				const pending = unsavedInput();
				const kept = await keep();
				const packSaved = shared || maker?.getAttribute('data-step') === 'saved';
				const message = !kept ? COPY.discard.draft
					: revising && !packSaved && (state.files.length || state.own) ? COPY.discard.revision
						: maker && !packSaved ? COPY.discard.pack : reading ? COPY.discard.reading : pending;
				if (message && !await discard(message)) {
					if (message === COPY.discard.teamChoice) focusOn(find(`input[name="rs-team"][value="${teamChoice}"]`));
					return;
				}
				if (!overlay.isConnected) return;
				stopHelp();
				if (finished && pendingAuditFormat) host.useFormat(finished.id);
				host.closeModal(overlay, { remove: true });
				if (then) then();
				else if (applied) host.reload();
			} finally { leaving = false; }
		}

		function escape() {
			flush();
			if (editing) cancelHeading();
			else leave();
		}
		overlay.addEventListener('keydown', event => {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			escape();
		});
		overlay.addEventListener('cancel', event => {
			if (event.target !== overlay) return;
			event.preventDefault();
			escape();
		});

		// ---- upload ----

		const canRevise = !!inUse && !!Wizard.fromPackInUse(TeamPack.sessionArea(view));
		const initialTeamChoice = withTeam() ? 'team' : 'alone';
		let teamChoice = initialTeamChoice;
		function teamScreen() {
			const team = COPY.team;
			const option = (value, label) => {
				const disabled = value === 'alone' && packInUse;
				const radio = h('input', { type: 'radio', name: 'rs-team', value, disabled, 'aria-describedby': disabled ? 'rs-team-locked' : null });
				radio.checked = teamChoice === value;
				return h('label', { className: 'rs-team-choice' }, [
					radio, h('span', {}, [h('strong', { text: label }), disabled ? h('span', { className: 'rs-hint', id: 'rs-team-locked', text: team.locked }) : null]),
				]);
			};
			return h('section', { className: 'pw-card rs-start' }, [
				h('h1', { className: 'pw-heading', tabindex: '-1', text: COPY.label }),
				h('form', { className: 'rs-stack' }, [
					h('fieldset', { className: 'rs-team' }, [
						h('legend', { text: team.question }), option('alone', team.alone), option('team', team.together),
					]),
					packInUse ? trust.withInfo(h('span', { text: team.lockedLabel }), 'rs-team-lock-note', 'locked') : null,
					h('p', { className: 'rs-hint', 'data-team-folder': '', hidden: teamChoice !== 'team', text: team.folder }),
					problemNote(),
					h('div', { className: 'rs-row rs-team-actions' }, h('button', { type: 'submit', className: 'btn btn-primary', text: team.next, 'data-act': 'continue-team' })),
				]),
			]);
		}

		function continueTeam() {
			if (!trust.setWorkingWith(storage, teamChoice)) { problem(COPY.team.notSaved); return; }
			host.workingWithChanged();
			askingTeam = false;
			show();
			takeFirstFile();
		}

		function takeFirstFile() {
			if (askingTeam || held || !firstFile) return;
			const file = firstFile;
			firstFile = null;
			state = Setup.withStep(state, 'upload');
			addFiles([file]);
		}
		function heldScreen() {
			const notice = h('p', { className: 'pw-callout', role: 'note', text: held });
			return h('section', { className: 'pw-card' }, [
				h('h1', { className: 'pw-heading', tabindex: '-1', text: COPY.upload.heading }),
				inUse ? trust.withInfo(notice, 'rs-pack-lock-note', 'locked') : notice,
				h('div', { className: 'rs-row' }, [canRevise ? button('revise', COPY.held.revise, 'primary') : null, button('colleague', COPY.held.openOrganisation, canRevise ? 'secondary' : 'primary')]),
			]);
		}

		function unusedPartsNote(file) {
			const labels = view.WorkbenchSetupFile.COPY.partLabels;
			const parts = Array.isArray(file.unusedParts) ? file.unusedParts.filter(part => has(labels, part)).map(part => labels[part]) : [];
			return parts.length ? useSetupParts(parts) : '';
		}

		const fileError = file => (file.error === 'setupParts' && unusedPartsNote(file))
			|| (file.error === 'key' && file.where && COPY.upload.errors.keyAt(file.where)) || COPY.upload.errors[file.error] || COPY.upload.errors.unreadable;

		function fileRow(file) {
			const remove = button('remove', COPY.upload.remove, 'ghost', { 'data-file': file.id, 'aria-label': COPY.upload.removeLabel(file.name) });
			if (file.error) {
				return h('li', { className: 'rs-file' }, [
					h('div', { className: 'rs-file-problem' }, [h('strong', { text: file.name }), h('p', { className: 'rs-error', text: fileError(file) })]),
					remove,
				]);
			}
			const kinds = Setup.kindsFor(file);
			const problem = taken().failed.includes(file.id) ? COPY.upload.errors.nothing(COPY.upload.kinds[file.kind]) : '';
			const problemId = `rs-file-problem-${file.id}`;
			const kind = kinds.length ? h('select', { 'data-file': file.id, 'aria-label': COPY.upload.kindLabel(file.name), 'aria-describedby': problem ? problemId : null },
				kinds.map(id => h('option', { value: id, text: COPY.upload.kinds[id] }))) : h('span', { className: 'rs-file-kind', text: COPY.upload.kinds[file.kind] });
			if (kinds.length) kind.value = file.kind;
			const note = file.stills ? recordingNote(file) : unusedPartsNote(file);
			return h('li', { className: 'rs-file' }, [h('strong', { text: file.name }), kind, remove, problem ? h('p', { className: 'rs-error rs-file-note', id: problemId, text: problem }) : null, note ? h('p', { className: 'rs-hint rs-file-note', text: note }) : null]);
		}
		// What became of a recording, or why it is of no use here.
		function recordingNote(file) {
			if (!SetupAi || !host.ai.status(SetupAi.RECORDING_FEATURE_ID)) return COPY.upload.recording.noAi;
			if (Setup.canCheck(state) && !Setup.canDraft(state)) return COPY.upload.recording.needsReport;
			if (!usable(file) && file.passages.length) return COPY.upload.recording.noCapitals;
			return file.passages.length ? COPY.upload.recording.speech : COPY.upload.recording.pictures;
		}

		function leftOut() {
			const { warnings } = taken();
			return warnings.length ? h('details', { className: 'rs-line' }, [
				h('summary', { text: COPY.upload.warnings }),
				h('ul', {}, warnings.map(warning => h('li', {}, [h('strong', { text: (state.files.find(file => file.id === warning.file) || {}).name || '' }), ' ', warning.text]))),
			]) : null;
		}

		// What stops the next screen, or '' where nothing does.
		const uploadNeeds = () => Setup.needsFileAgain(state) ? COPY.upload.errors.redrop
			: !Setup.canCheck(state) ? (Setup.recordings(state).length ? COPY.upload.recording.needsReport : COPY.upload.needsFile)
				: taken().failed.length ? COPY.upload.needsFix : '';

		function uploadScreen() {
			const count = state.files.length;
			const ready = Setup.readable(state);
			const input = h('input', { type: 'file', multiple: true, accept: ACCEPT, className: 'is-hidden', tabindex: '-1', 'aria-label': COPY.upload.choose });
			input.addEventListener('change', () => { const files = Array.from(input.files || []); input.value = ''; addFiles(files); });
			const others = reading ? null : h('div', { className: 'rs-row rs-start-options' }, [
				ready.length || !(base.reportKit.own || keptTemplate || origin === 'saved' || revising) ? null : button('without-files', COPY.upload.sameFormat, 'ghost'),
				ready.length ? null : button('fettle-format', COPY.upload.withoutFiles, 'ghost'),
			]);
			const body = count || reading ? [
				h('div', { className: 'rs-spread' }, [
					h('strong', { className: 'rs-reading', text: reading ? COPY.upload.reading : COPY.upload.filesRead(ready.length, count) }),
					reading ? button('stop-reading', COPY.upload.stopReading) : addButton(),
				]),
				count ? h('ul', { className: 'rs-files' }, state.files.map(fileRow)) : null,
				leftOut(),
				helpChoice(),
				reading ? null : h('div', { className: 'rs-row' }, [button('check', COPY.upload.next, 'primary')]),
			] : [
				h('div', { className: 'rs-drop' }, [
					h('p', { className: 'rs-drop-title', text: COPY.upload.dropHeading }),
					h('p', { className: 'rs-hint', text: COPY.upload.dropHint }),
					button('choose', COPY.upload.choose, 'primary'),
				]),
			];
			return h('section', { className: 'pw-card rs-start' }, [
				h('h1', { className: 'pw-heading', tabindex: '-1', text: COPY.upload.heading }),
				unreadableDraft ? h('p', { className: 'pw-callout rs-draft-unreadable', role: 'note', text: COPY.upload.draftUnreadable }) : null,
				...body,
				problemNote(),
				notKeptNote(),
				others,
				input,
				h('p', { className: 'rs-hint rs-device', text: COPY.upload.onDevice }),
			]);
		}

		// A video can take a while, so the screen says how far it has got.
		async function readRecording(file) {
			try {
				return Object.assign({ looksLike: 'recording' }, await Recording.readVideo(file, {
					window: view,
					going: () => overlay.isConnected && !stopped,
					seen: share => { const line = find('.rs-reading'); if (line) line.textContent = COPY.upload.readingVideo(file.name, Math.round(share * 100)); },
				}));
			} catch (_) {
				return { error: 'video' };
			}
		}

		async function readFile(file) {
			const named = refusedName(file.name);
			if (named) return named;
			if (Recording.isVideo(file.name)) return readRecording(file);
			const word = WORD_FILE.test(file.name);
			const transcript = Recording.isTranscript(file.name);
			try {
				const bytes = await Generate.readFile(file);
				if (transcript) {
					const text = new TextDecoder().decode(bytes);
					const written = keyInText(text);
					if (written) return written;
					const heard = Recording.readTranscript(text);
					// Reading takes out markup, which can join up a key it had split.
					const said = keyInTranscript(heard);
					if (said) return said;
					return heard.passages.length ? Object.assign({ looksLike: 'recording' }, heard) : { error: 'transcript' };
				}
				if (!word) return await Choices.read(file.name, bytes, view);
				const key = refusedFor(KeyCheck.inZip(bytes, engine.libraries));
				if (key) return key;
				return { bytes, outline: engine.writer.readOutline(bytes, { libraries: engine.libraries }) };
			} catch (_) {
				return { error: 'unreadable' };
			}
		}
		const sameFile = (a, b) => a.name === b.name && (sameBytes(a.bytes, b.bytes) || (!!a.text && a.text === b.text)
			|| (!!a.stills && !!b.stills && JSON.stringify([a.stills, a.passages]) === JSON.stringify([b.stills, b.passages]))
			|| (!!a.document && !!b.document && JSON.stringify(a.document) === JSON.stringify(b.document)
				&& JSON.stringify(a.unusedParts) === JSON.stringify(b.unusedParts)));

		async function addFiles(files) {
			if (!files.length || reading || state.step !== 'upload') return;
			reading = true;
			stopped = false;
			stopHelp();
			render();
			focusOn(find('[data-act="stop-reading"]'));
			say(COPY.upload.reading);
			for (const file of files) {
				const read = await askedAbout(() => readFile(file), file.name);
				if (stopped || !overlay.isConnected) break;
				const name = nameToShow(file.name);
				const missing = state.files.find(other => other.name === name && Setup.awaitingFile(other));
				if (missing) {
					state = Setup.restoreFile(state, missing, read);
					continue;
				}
				// The same file added twice counts once, as what the person said
				// it is. Another copy of one that could not be read takes its place.
				if (state.files.some(other => sameFile(other, Object.assign({ name }, read)))) continue;
				state.files.filter(other => other.name === name && other.error)
					.forEach(other => { state = Setup.withoutFile(state, other.id); });
				state = Setup.withFile(state, name, read);
			}
			reading = false;
			if (!overlay.isConnected) return;
			keep();
			render();
			focusOn(find('[data-act="choose"]'));
			const failed = state.files.find(file => file.error && files.some(picked => nameToShow(picked.name) === file.name));
			say(failed ? `${failed.name}. ${fileError(failed)}`
				: COPY.upload.filesRead(Setup.readable(state).length, state.files.length));
		}

		async function removeFile(id) {
			const file = state.files.find(entry => entry.id === id);
			if (!file) return;
			if ((Setup.awaitingFile(file) || !file.error)
				&& (made || Object.keys(state.answers).length || Object.keys(state.headings).length || Object.keys(state.settings).length)
				&& !await discard(COPY.discard.file)) return;
			stopHelp();
			state = Setup.withoutFile(state, id);
			// Answers and headings belong to the files they were given for.
			if (!state.files.length) { state = Setup.create(); typed.clear(); }
			keep();
			render();
			focusOn(find('[data-act="choose"]'));
			say(COPY.upload.removed);
		}

		function goToCheck() {
			if (reading) return;
			const needs = uploadNeeds();
			if (needs) {
				problem(needs);
				return;
			}
			state = Setup.withStep(state, 'check');
			asked = null;
			choosing = null;
			reviewing = false;
			keep();
			show();
			if (wantsHelp && helpStatus() === 'ready' && unhelped()) seekHelp();
		}

		// ---- help from an AI model ----

		const SetupAi = host.ai ? view.WorkbenchSetupAi : null;

		/* The recordings a model may answer from. Names can't be found in a
		   transcript without capitals, and an organisation may offer help
		   without offering this. */
		const usable = file => file.stills.length > 0 || Recording.hasCapitals(file.passages);
		const recorded = () => (SetupAi && host.ai.status(SetupAi.RECORDING_FEATURE_ID) ? Setup.recordings(state).filter(usable) : []);
		const feature = () => SetupAi.featureFor(recorded());

		// What the files that would be asked about hold of a client, read once
		// for each set of them.
		let seen = { files: null };
		function privacy() {
			const withRecordings = recorded().length > 0;
			if (seen.files !== state.files || seen.withRecordings !== withRecordings) {
				const without = Object.assign({}, state, { files: state.files.filter(file => !file.stills) });
				seen = { files: state.files, withRecordings, of: Setup.privacy(withRecordings ? state : without), documents: Setup.privacy(without) };
			}
			return seen.of;
		}
		/* 'ready' to ask, 'restricted' where these files may not go to the
		   model connected, else the host's own status. */
		function helpStatus() {
			if (!SetupAi || !Setup.canDraft(state)) return '';
			const status = host.ai.status(feature());
			return status === 'ready' && privacy().clientMaterial && !host.ai.mayReceiveClientMaterial() ? 'restricted' : status;
		}
		const unhelped = () => !!made && made.questions.some(question => !question.answer && !question.suggestion);
		const helpOutline = () => SetupAi.outline(made, privacy(), { ask: asks, answer: (question, choice) => choiceLabel(question.reason, choice) }, recorded());
		const helpRequest = outline => SetupAi.request(outline, host.ai.contextFields(feature()), privacy().clientMaterial);
		const withIcon = node => { node.insertAdjacentHTML('afterbegin', host.ai.icon); return node; };

		function stopHelp() {
			const { controller } = help;
			help = { status: 'idle' };
			arrived = null;
			if (controller) controller.abort();
		}

		// The request as it would go, for the person to read first.
		function sentDetails() {
			const details = h('details', { className: 'rs-sent' }, [h('summary', { text: COPY.ai.sent })]);
			const fill = () => {
				while (details.children.length > 1) details.lastChild.remove();
				const outline = made || compose() ? helpOutline() : null;
				if (!outline || !outline.safe) { details.append(h('p', { text: COPY.ai.unsafe })); return; }
				const { setupHeadings = [], setupQuestions = [], setupExcerpts = [], recordingStills = [], recordingSpeech = [] } = helpRequest(outline).context;
				const excerpts = new Map(setupExcerpts.map(entry => [entry.question, entry.text]));
				const takeOut = still => {
					const at = outline.stills.indexOf(still);
					state = Setup.withoutStill(state, still.file, still.at);
					keep();
					// With the last of its pictures gone, a recording may leave
					// nothing to send, and the ways to ask change with that.
					if (!outline.stills.slice(1).length) { helpChanged(); say(COPY.ai.stillRemoved); return; }
					fill();
					const left = details.querySelectorAll('.rs-stills button');
					focusOn(left[Math.min(at, left.length - 1)] || details.querySelector('summary'), { preventScroll: true });
					say(COPY.ai.stillRemoved);
				};
				details.append(...[
					h('p', { className: 'rs-hint', text: recordingStills.length ? COPY.ai.sentStillsHint : COPY.ai.sentHint }),
					recordingStills.length ? h('h3', { text: COPY.ai.sentStills }) : null,
					recordingStills.length ? h('ul', { className: 'rs-stills' }, recordingStills.map(({ id }) => {
						const still = outline.stills.find(entry => entry.id === id);
						const { name } = outline.moments.get(id);
						const remove = h('button', { type: 'button', className: 'pw-link', text: COPY.ai.removeStill, 'aria-label': COPY.ai.removeStillLabel(still.time, name) });
						remove.addEventListener('click', () => takeOut(still));
						return h('li', {}, [h('img', { src: still.image, alt: COPY.ai.stillAlt(still.time, name) }), h('div', { className: 'rs-spread' }, [h('span', { text: still.time }), remove])]);
					})) : null,
					recordingSpeech.length ? h('h3', { text: COPY.ai.sentSpeech }) : null,
					recordingSpeech.length ? h('ul', {}, recordingSpeech.map(passage => h('li', { text: passage.text }))) : null,
					h('h3', { text: COPY.ai.sentHeadings }),
					h('ul', {}, setupHeadings.map(heading => h('li', { text: heading.text }))),
					h('h3', { text: COPY.ai.sentQuestions }),
					h('ul', {}, setupQuestions.map(question => h('li', {}, [
						question.under.length ? h('span', { className: 'rs-place', text: question.under[question.under.length - 1] }) : null,
						question.ask,
						(excerpts.get(question.id) || []).length ? h('ul', {}, excerpts.get(question.id).map(text => h('li', { text }))) : null,
					]))),
				].filter(Boolean));
			};
			details.addEventListener('toggle', () => { if (details.open && details.children.length === 1) fill(); });
			return details;
		}

		// What stands between the person and asking, with the way past it.
		function helpBlocked(status) {
			if (status === 'none') return [button('ai-settings', COPY.ai.connect, 'ghost')];
			if (status === 'off') return [button('ai-on', recorded().length ? COPY.ai.turnOnRecording : COPY.ai.turnOn, 'ghost')];
			// The documents alone may be allowed where a recording is not.
			const fromRecording = recorded().length > 0 && !(privacy(), seen.documents).clientMaterial;
			return [h('p', { text: fromRecording ? COPY.ai.restrictedRecording : COPY.ai.restricted }), button('ai-settings', COPY.ai.settings, 'ghost')];
		}

		// What to read before asking: where the model runs, and that a picture
		// goes as it is.
		const helpHint = () => h('p', { className: 'rs-hint', id: 'rs-help-runs', text: [
			COPY.ai.runs[host.ai.runs()] || COPY.ai.runs.none,
			recorded().some(file => file.stills.length) ? COPY.ai.picturesAsTheyAre : '',
		].filter(Boolean).join(' ') });

		function helpChoice() {
			const status = helpStatus();
			if (!status) return null;
			if (status !== 'ready') return h('div', { className: 'rs-line rs-row', id: 'rs-help-choice' }, helpBlocked(status));
			const box = h('input', { type: 'checkbox', id: 'rs-help', 'aria-describedby': 'rs-help-runs' });
			box.checked = wantsHelp;
			box.addEventListener('change', () => { wantsHelp = box.checked; });
			return h('div', { className: 'rs-line', id: 'rs-help-choice' }, [
				h('label', { className: 'rs-choice' }, [box, h('span', { text: recorded().length ? COPY.ai.suggestRecording : COPY.ai.suggest })]),
				helpHint(),
				sentDetails(),
			]);
		}

		const helpBox = h('div', { className: 'rs-help' });
		function helpParts() {
			if (!asked) return [];
			if (help.status === 'working') return [h('p', { text: COPY.ai.asking }), button('cancel-help', COPY.ai.cancel, 'ghost')];
			if (help.status === 'done') return help.message ? [h('p', { text: help.message })] : [];
			const status = helpStatus();
			if (!status || !unhelped()) return [];
			if (status !== 'ready') return helpBlocked(status);
			const failed = help.status === 'failed';
			return [
				failed ? h('p', { className: 'rs-error', text: help.message }) : null,
				withIcon(button('ask-help', failed ? COPY.ai.askAgain : COPY.ai.ask, 'secondary', { className: 'btn btn-secondary btn-sm ai-trigger', 'aria-describedby': 'rs-help-runs' })),
				helpHint(),
				sentDetails(),
			];
		}
		function drawHelp() {
			const focused = helpBox.contains(doc.activeElement);
			helpBox.replaceChildren(...helpParts().filter(Boolean));
			helpBox.hidden = !helpBox.children.length;
			if (focused) focusOn(helpBox.querySelector('button') || find('.rs-ask'), { preventScroll: true });
		}
		// The help on this screen, after its settings changed.
		function helpChanged() {
			if (state.step === 'check') {
				drawHelp();
				focusOn(helpBox.querySelector('button') || find('.rs-ask'), { preventScroll: true });
				return;
			}
			const choice = helpChoice();
			find('#rs-help-choice').replaceWith(choice || '');
			focusOn((choice && choice.querySelector('input, button')) || find('[data-act="check"]'), { preventScroll: true });
		}
		function helpFailed(message) {
			help = { status: 'failed', message };
			drawHelp();
			say(message);
		}

		async function seekHelp() {
			if (help.status === 'working') return;
			if (helpStatus() !== 'ready' || !made) { drawHelp(); return; }
			const outline = helpOutline();
			if (!outline.safe) { helpFailed(COPY.ai.unsafe); return; }
			const controller = new view.AbortController();
			help = { status: 'working', controller };
			drawHelp();
			say(COPY.ai.asking);
			let result = null;
			try {
				result = await host.ai.complete(helpRequest(outline), controller.signal);
			} catch (error) {
				if (view.console && view.console.warn) view.console.warn('Asking for suggestions failed:', error);
			}
			// Cancelled, left or made out of date by other files.
			if (help.controller !== controller || !overlay.isConnected) return;
			const reply = result && result.ok ? SetupAi.verify(result.data, outline) : null;
			if (!reply) { helpFailed((result && result.message) || COPY.ai.failed); return; }
			arrived = () => takeHelp(reply.suggestions);
			if (!editing) takeArrived();
		}
		function takeArrived() {
			const take = arrived;
			arrived = null;
			if (take) take();
		}

		function takeHelp(suggestions) {
			flush();
			const before = state;
			const taken = Setup.withSuggestions(state, made.questions, suggestions, { contract, label: COPY.formatName });
			state = taken.state;
			if (!compose()) { state = before; compose(); helpFailed(COPY.ai.failed); return; }
			keep();
			const message = taken.kept ? COPY.ai.received(taken.answered, taken.kept - taken.answered) : COPY.ai.none;
			help = { status: 'done', message };
			if (state.step === 'check') keepingPlace();
			say(message);
		}

		/* Redraw the check for answers the person did not give, leaving what
		   they are reading, and the control they are on, where it is. */
		function keepingPlace() {
			const own = !!choosing || (!!asked && (typed.has(asked.id) || (!!asked.answer && !byAi(asked))));
			asked = asked && (made.questions.find(question => question.id === asked.id) || null);
			const active = doc.activeElement;
			const panel = find('.rs-question');
			const sheet = find('.rs-sheet');
			const part = node => (node && node.closest('.rs-part') ? node.closest('.rs-part').dataset.name : '');
			const named = name => Array.from(sheet.querySelectorAll('.rs-part')).find(node => node.dataset.name === name);
			const reading = part(Array.from(sheet.querySelectorAll('.rs-part')).find(node => node.getBoundingClientRect().bottom > 0));
			let back = null;
			if (sheet.contains(active)) {
				const { heading } = active.dataset;
				const name = part(active);
				back = () => (heading && changeButton(heading)) || (named(name) && named(name).querySelector('summary'));
			} else if (helpBox.contains(active)) {
				back = () => helpBox.querySelector('button') || find('.rs-ask');
			} else if (panel.contains(active) && !own) {
				const selector = active.name === 'rs-answer' ? `input[name="rs-answer"][value="${active.value}"]` : active.dataset.act ? `[data-act="${active.dataset.act}"]` : '.rs-ask';
				back = () => panel.querySelector(selector) || find('.rs-ask');
			}
			holding(() => named(reading), drawSheet);
			if (own) refreshPanel();
			else drawPanel();
			drawHelp();
			if (back) focusOn(back(), { preventScroll: true });
		}

		// ---- the draft ----

		function compose() {
			made = null;
			page = null;
			choices = null;
			try {
				const drafted = Setup.canDraft(state) ? Setup.draft(state, { contract, label: COPY.formatName })
					: { document: null, structure: null, headings: [], questions: [], notes: [] };
				const { setup } = taken();
				// Auditpad's own format stands in for the one in use, unless the
				// files bring another.
				const start = state.own === 'fettle' && !Setup.canDraft(state) && JSON.stringify(setup.reportKit) === JSON.stringify(base.reportKit)
					? Choices.inFettleFormat(setup) : setup;
				const now = Choices.settle(start, { answers: state.settings, origin, chosen, structure: drafted.structure, reportContent: content, withTeam: withTeam() });
				const kit = drafted.document || now.setup.reportKit.own;
				page = ReportDocument.buildReportModel(host.sampleAudit(), Object.assign({ images: 'sources', trace: true, readingCopy: true },
					kit ? { kit: content.validateReportKitDocument(kit) } : { reportKit: now.setup.reportKit.id })).page();
				made = drafted;
				choices = now;
			} catch (error) {
				if (view.console && view.console.warn) view.console.warn('Sample report failed:', error);
			}
			return !!made;
		}
		const openCount = () => made.questions.filter(question => !question.answer).length;

		const openSettings = () => choices.settings.filter(setting => setting.state === 'open');
		const settingOf = id => choices.settings.find(setting => setting.id === id) || null;
		/* Settle on what to show: the question or setting the person was on,
		   else the first question still open, then the first setting. Neither
		   once none are left. */
		function settle() {
			const named = /^setting:(.+)$/.exec(state.current || '');
			const setting = named ? settingOf(named[1]) : null;
			asked = setting ? null : made.questions.find(question => question.id === state.current) || Setup.nextOpen(made.questions, '') || null;
			const shown = asked ? null : setting || openSettings()[0] || null;
			choosing = shown && shown.id;
			state = Setup.withCurrent(state, asked ? asked.id : choosing ? `setting:${choosing}` : null);
		}
		function nextSetting(id) {
			const all = choices.settings;
			const at = all.findIndex(setting => setting.id === id);
			if (reviewing === 'all') return all[at + 1] || null;
			const open = openSettings().filter(setting => setting.id !== id);
			return open.find(setting => all.indexOf(setting) > at) || open[0] || null;
		}

		// ---- check: the sample report ----

		const partsAt = path => Array.from(main.querySelectorAll('.rs-sheet [data-part]')).filter(node => node.dataset.part === path);
		/* Where a part prints: its own blocks, else those of the part that
		   holds it, since a list item or a table cell has no block of its own. */
		function printed(path) {
			for (let at = path; at; at = at.includes('.') ? at.slice(0, at.lastIndexOf('.')) : '') {
				const nodes = partsAt(at);
				if (nodes.length) return nodes;
			}
			return [];
		}

		function drawSheet() {
			const sheet = find('.rs-sheet');
			const opened = new Set(Array.from(sheet.querySelectorAll('.rs-part[open]')).map(node => node.dataset.name));
			const first = !sheet.querySelector('.rs-part');
			const seen = {};
			const parts = page.sections.map((section, index) => {
				seen[section.heading] = (seen[section.heading] || 0) + 1;
				const name = `${section.heading}\n${seen[section.heading]}`;
				const body = h('div', { className: 'rs-body' });
				body.innerHTML = ReportExports.renderBlocks(section.blocks, { headings: true, parts: true });
				const details = h('details', { className: 'rs-part', 'data-part': section.part, 'data-name': name }, [h('summary', {}, [h('h2', { text: section.heading })]), body]);
				details.open = first ? index === 0 : opened.has(name);
				return details;
			});
			sheet.replaceChildren(h('p', { className: 'rs-title', text: page.title }), ...parts);

			made.headings.filter(entry => entry.fixed).forEach(entry => {
				const node = partsAt(entry.path)[0];
				if (!node) return;
				const change = button('change', COPY.check.change, 'ghost', { 'data-heading': entry.key, 'aria-label': COPY.check.changeLabel(entry.heading) });
				if (node.matches('.rs-part')) {
					node.querySelector('.rs-body').prepend(h('div', { className: 'rs-change' }, [change]));
				} else if (/^H\d$/.test(node.tagName)) {
					const row = h('div', { className: 'rs-change rs-change-inline' });
					node.replaceWith(row);
					row.append(node, change);
				}
			});
			(asked ? asked.paths : []).forEach(path => printed(path).forEach(node => node.classList.add('rs-mark')));
			const marked = find('.rs-mark');
			if (marked && marked.closest('.rs-part')) marked.closest('.rs-part').open = true;
		}

		function showMarked(focus) {
			const marked = find('.rs-mark');
			if (!marked) return;
			const part = marked.closest('.rs-part');
			if (part) part.open = true;
			if (marked.scrollIntoView) marked.scrollIntoView({ block: marked.offsetHeight > view.innerHeight / 2 ? 'start' : 'center' });
			if (!focus) return;
			const target = marked.matches('.rs-part') ? marked.querySelector('summary') : marked;
			if (target === marked) target.setAttribute('tabindex', '-1');
			target.focus({ preventScroll: true });
		}

		/* Redraw around an element that must not move on screen. */
		function holding(anchor, redraw) {
			const before = anchor() ? anchor().getBoundingClientRect().top : null;
			redraw();
			const after = anchor() ? anchor().getBoundingClientRect().top : null;
			if (before !== null && after !== null && overlay.scrollTop !== undefined) overlay.scrollTop += after - before;
		}

		// ---- check: the question ----

		const shareButton = (kind = 'secondary') => withTeam() ? button('pack', COPY.finish.pack, kind) : null;
		const finishFoot = () => h('div', { className: 'rs-line rs-stack' }, [
			h('p', { className: 'rs-hint', text: COPY.check.finishHint }),
			h('div', { className: 'rs-row' }, [
				revising ? null : button('finish', COPY.check.finish, 'ghost'), shareButton(),
			]),
		]);
		const problemNote = () => {
			const note = h('p', { className: 'pw-callout rs-problem', role: 'alert', tabindex: '-1' });
			note.hidden = true;
			return note;
		};

		function donePanel() {
			const any = made.questions.length > 0;
			const given = made.questions.filter(byAi).length;
			const text = made.document ? (any ? COPY.check.doneText : COPY.check.settledText) : choices.setup.reportKit.own ? COPY.check.keptText : COPY.check.fettleText;
			return [
				h('h2', { tabindex: '-1', className: 'rs-ask', text: COPY.check.doneHeading }),
				h('p', { text }),
				given ? h('div', { className: 'pw-callout rs-row' }, [h('p', { text: COPY.ai.given(given) }), button('review-ai', COPY.ai.review, 'ghost')]) : null,
				problemNote(),
				h('div', { className: 'rs-row' }, [
					revising ? null : button('finish', COPY.check.use, withTeam() ? 'secondary' : 'primary'),
					shareButton('primary'),
					any || choices.settings.length ? button('review-answers', COPY.check.reviewAnswers, 'ghost') : null,
				]),
			];
		}

		// The templates whose own words the question shows beside a report's.
		const templatesBeside = item => (item.wordings.length > 1 ? Setup.readable(state).filter(file => file.kind === 'template' && item.wordings.some(entry => entry.from.includes(file.id))) : []);

		/* The files a wording was found in, by name, where another report says
		   something else in that place or nothing at all, or where the
		   template's own words stand beside a report's. */
		function filesOf(item, wording) {
			const files = Setup.readable(state);
			const reports = files.filter(file => file.kind === 'report');
			const templates = files.filter(file => file.kind === 'template');
			const apart = reports.length > 1 && (item.wordings.length > 1 || item.from.length === 1);
			return (templatesBeside(item).length ? templates.concat(reports) : apart ? reports : []).filter(file => wording.from.includes(file.id)).map(file => file.name).join(', ');
		}

		// The first few of a list, with the others one step away.
		function firstFew(entries, more) {
			const list = shown => h('ul', { className: 'rs-passages' }, shown);
			const rest = entries.slice(PASSAGES_SHOWN);
			return [list(entries.slice(0, PASSAGES_SHOWN)), rest.length ? h('details', {}, [h('summary', { text: more(rest.length) }), list(rest)]) : null];
		}

		function passages(question) {
			const shown = question.items.filter(item => item.wordings.length);
			if (!shown.length) return null;
			const words = (item, wording) => {
				const name = filesOf(item, wording);
				const [start, rest] = startOf(passage(wording.text));
				return [
					name ? h('span', { className: 'rs-place', text: name }) : null,
					h('span', { className: 'rs-passage', text: rest ? `${start}…` : start }),
					rest ? h('details', {}, [h('summary', { text: COPY.check.showRest, 'aria-label': name ? COPY.check.showRestOf(name) : null }), h('span', { className: 'rs-passage', text: rest.trim() })]) : null,
				];
			};
			const wordings = item => item.wordings.map(wording => h('li', {}, words(item, wording)));
			const place = item => h('li', {}, [
				item.at.length ? h('span', { className: 'rs-place', text: passage(item.at[item.at.length - 1]) }) : null,
			].concat(item.wordings.length > 1 ? firstFew(wordings(item), COPY.check.moreWordings) : words(item, item.wordings[0])));
			const several = question.items.length > 1;
			return h('div', { className: 'rs-words' }, [
				h('p', { className: 'rs-words-label', text: several ? `${COPY.check.yourWords}: ${COPY.check.places(question.items.length)}` : COPY.check.yourWords }),
			].concat(several ? firstFew(shown.map(place), COPY.check.morePlaces) : firstFew(wordings(shown[0]), COPY.check.moreWordings)));
		}

		// The picture or the words that settled a suggestion, for the person to
		// judge it by. They may have taken the recording out since.
		function settledBy(moment) {
			const file = moment && Setup.recordings(state).find(entry => entry.name === moment.name);
			if (!file) return null;
			const still = file.stills.find(entry => entry.at === moment.at);
			const said = file.passages.find(entry => entry.at === moment.at);
			if (!still && !said) return null;
			const time = Recording.clock(moment.at);
			return h('details', { className: 'rs-moment' }, [
				h('summary', { text: COPY.ai.settledAt(time, moment.name) }),
				still ? h('img', { src: still.image, alt: COPY.ai.stillAlt(time, moment.name) }) : h('p', { text: said.text }),
			]);
		}

		// What an answer is called beside the wordings it is chosen from.
		const answerText = (question, choice) => {
			if (choice !== 'fixed') return choiceLabel(question.reason, choice);
			if (question.items.some(item => item.keepsFirst)) return COPY.check.keepFirst;
			const beside = new Set([].concat(...question.items.map(templatesBeside)));
			return beside.size ? COPY.check.keepTemplate(beside.size) : choiceLabel(question.reason, choice);
		};

		function suggested(question) {
			return h('div', { className: 'ai-surface rs-suggested', role: 'group', 'aria-label': COPY.ai.suggestion }, [
				withIcon(h('p', { className: 'ai-draft-flag' }, [h('span', { className: 'rs-suggested-flag' })])),
				h('p', { text: answerText(question, question.suggestion.choice) }),
				settledBy(question.suggestion.moment),
				h('div', {}, [button('use-suggestion', COPY.ai.use, 'secondary', { className: 'btn btn-secondary btn-sm' })]),
			]);
		}

		function questionPanel() {
			const question = asked;
			const wording = COPY.reasons[question.reason] || COPY.reasons.varies;
			const chosen = question.answer ? question.answer.choice : typed.has(question.id) ? 'text' : '';
			const { suggestion } = question;
			// A suggestion, or an answer once taken from one, can be a choice
			// the question does not offer by itself.
			const choices = Array.from(new Set(question.choices.concat(suggestion ? suggestion.choice : [], question.answer ? question.answer.choice : []))).filter(choice => choice !== 'text').concat('text');
			const text = h('textarea', { id: 'rs-text', rows: '3', 'aria-describedby': 'rs-answer-status' });
			text.value = question.answer && question.answer.choice === 'text' ? question.answer.text : typed.get(question.id) || '';
			const own = h('div', { className: 'rs-own' }, [h('label', { for: 'rs-text', text: COPY.check.answerLabel }), text]);
			own.hidden = chosen !== 'text';
			const legend = h('legend', { tabindex: '-1', className: 'rs-ask', text: wording.ask });
			const several = question.item === undefined && question.items.length > 1;
			const fieldset = h('fieldset', {}, [
				legend,
				wording.why ? h('p', { className: 'rs-hint', text: wording.why }) : null,
				passages(question),
				suggestion ? suggested(question) : null,
				several ? button('split', COPY.check.oneAtATime, 'ghost') : null,
				question.item !== undefined ? button('together', COPY.check.together, 'ghost') : null,
				h('div', { className: 'rs-choices' }, choices.map(choice => {
					const radio = h('input', { type: 'radio', name: 'rs-answer', value: choice });
					radio.checked = choice === chosen;
					return h('label', {}, [radio, h('span', { text: answerText(question, choice) })]);
				})),
				own,
			]);
			let pause = null;
			const take = () => {
				if (pause === null) return;
				view.clearTimeout(pause);
				pause = null;
				answer('text');
			};
			text.addEventListener('input', () => {
				typed.set(question.id, text.value);
				view.clearTimeout(pause);
				pause = view.setTimeout(take, TYPING_PAUSE);
			});
			text.addEventListener('change', take);
			flush = take;
			return [
				h('div', { className: 'rs-spread' }, [question.paths.length ? button('show-part', partName(question), 'ghost', { 'aria-label': COPY.check.showPart(partName(question)) }) : h('strong', { text: partName(question) }), h('span', { className: 'rs-hint rs-count' })]),
				fieldset,
				h('p', { id: 'rs-answer-status', className: 'rs-hint rs-answer-status' }),
				problemNote(),
				h('div', { className: 'rs-row rs-actions' }, [button('next', COPY.check.next), button('clear', COPY.check.clear, 'ghost')]),
				finishFoot(),
			];
		}

		// Where Next leads: the next open question, or, for someone going
		// back over their answers, the next in order. Null ends the check.
		function following() {
			const at = made.questions.findIndex(question => question.id === asked.id);
			if (reviewing === 'ai') {
				const given = made.questions.filter(question => byAi(question) && question.id !== asked.id);
				return given.find(question => made.questions.indexOf(question) > at) || given[0] || Setup.nextOpen(made.questions, asked.id);
			}
			return (reviewing && made.questions[at + 1]) || Setup.nextOpen(made.questions, asked.id);
		}

		// Where Next leads from a question: to another, to the settings, or to
		// the end.
		function onward() {
			const question = following();
			const at = made.questions.findIndex(entry => entry.id === asked.id);
			const round = !question || (reviewing !== 'ai' && made.questions.indexOf(question) <= at);
			const [setting] = round ? (reviewing === 'all' ? choices.settings : openSettings()) : [];
			return { question, setting, round };
		}

		function refreshPanel() {
			if (!asked) return;
			const answered = !!asked.answer;
			const next = find('.rs-question [data-act="next"]');
			const { question, setting } = onward();
			const flag = find('.rs-suggested-flag');
			if (flag) {
				flag.textContent = byAi(asked) ? COPY.ai.answer : asked.suggestion && !asked.suggestion.sure ? COPY.ai.unsure : COPY.ai.suggestion;
				find('[data-act="use-suggestion"]').parentNode.hidden = !!find(`input[name="rs-answer"][value="${asked.suggestion.choice}"]`).checked;
			}
			find('.rs-count').textContent = COPY.check.openCount(openCount());
			next.textContent = byAi(asked) ? COPY.ai.keep : !answered ? COPY.check.leave : setting ? COPY.settings.next : question ? COPY.check.next : COPY.check.review;
			next.className = `btn btn-${answered ? 'primary' : 'secondary'}`;
			find('[data-act="clear"]').hidden = !answered;
			const writingOwn = !!find('input[name="rs-answer"][value="text"]').checked;
			find('.rs-own').hidden = !writingOwn;
			find('.rs-answer-status').textContent = byAi(asked) ? COPY.ai.chosen : answered ? COPY.check.answered : writingOwn ? COPY.check.needsText : COPY.check.leftOpen;
		}

		function drawPanel() {
			const panel = find('.rs-question');
			flush = () => {};
			panel.setAttribute('aria-label', choosing ? COPY.settings.panelLabel : COPY.check.panelLabel);
			panel.replaceChildren(...[asked ? helpBox : null].concat(asked ? questionPanel() : choosing ? settingPanel() : donePanel()).filter(Boolean));
			drawHelp();
			refreshPanel();
			if (choosing) refreshSetting();
		}

		// ---- check: the settings ----

		function optionText(id, value) {
			if (id === 'statement' && value !== Choices.NO_STATEMENT) {
				return (view.FettleStatementHTML.STATEMENT_PRESETS.find(preset => preset.id === value) || {}).label || value;
			}
			const words = COPY.settings.options[id][value];
			return typeof words === 'function' ? words(view.WorkbenchReportVersion.first('date', new Date())) : words;
		}
		const inputsOf = name => Array.from(find('.rs-question').querySelectorAll(`[name="rs-setting-${name}"]`));
		const kindLabel = id => WorkbenchCopy.peopleContent.kinds[id] || id;

		// One name and Edit button for each kind, with its line under it once
		// opened. `watch` reports typing not yet taken in.
		function kindRows(fields, value, watch) {
			return h('ul', { className: 'rs-settings' }, fields.map(({ name }) => {
				const id = `rs-setting-${name}`;
				const error = h('p', { className: 'rs-error', id: `${id}-error` });
				const input = h('textarea', { id, name: id, rows: '3', 'aria-describedby': error.id });
				input.value = value[name];
				input.addEventListener('input', () => { watch(true); error.textContent = ''; input.removeAttribute('aria-invalid'); });
				input.addEventListener('change', () => watch(false));
				const editor = h('div', { className: 'form-group pw-field', id: `${id}-editor` }, [h('label', { for: id, text: COPY.settings.lineLabel(kindLabel(name)) }), error, input]);
				editor.hidden = true;
				return h('li', {}, [
					h('div', { className: 'rs-spread' }, [
						h('span', { text: kindLabel(name) }),
						button('edit-kind', COPY.settings.edit, 'secondary', { className: 'btn btn-secondary btn-sm', 'data-kind': name, 'aria-label': COPY.settings.editKind(kindLabel(name)), 'aria-expanded': 'false', 'aria-controls': editor.id }),
					]),
					editor,
				]);
			}));
		}
		function openKind(name, open) {
			const toggle = find(`[data-act="edit-kind"][data-kind="${name}"]`);
			toggle.setAttribute('aria-expanded', String(open));
			find(`#rs-setting-${name}-editor`).hidden = !open;
		}

		// The statement's parts in print order, with the one block that can be
		// moved or taken out, then what each claim prints when it is answered No.
		const SUB_PARTS = ['nonCompliance', 'disproportionateBurden', 'outOfScope'];
		const CLAIMS = { burden: 'disproportionateBurden', scope: 'outOfScope' };
		function outlineList(value) {
			const { outline } = COPY.settings;
			const places = Object.keys(outline.parts);
			const arrow = (act, icon, label, off) => {
				const node = button(act, '', 'secondary', { className: 'btn btn-secondary btn-sm', 'aria-label': label });
				node.innerHTML = view.WorkbenchUtils.icon(icon);
				node.disabled = off;
				return node;
			};
			const shown = value.show === 'yes';
			const block = h('li', { className: 'rs-outline-block' }, [
				h('span', {}, [h('strong', { text: outline.block }), shown ? null : ` ${outline.notPrinted}`]),
				shown ? arrow('move-up', 'chevronUp', outline.moveUp, value.after === places[0]) : null,
				shown ? arrow('move-down', 'chevronDown', outline.moveDown, value.after === places[places.length - 1]) : null,
				button('toggle-block', shown ? outline.remove : outline.putBack, 'secondary', { className: 'btn btn-secondary btn-sm', 'aria-label': `${shown ? outline.remove : outline.putBack} ${outline.block}` }),
			]);
			return places.flatMap(place => [
				h('li', { className: SUB_PARTS.includes(place) ? 'rs-outline-sub' : '' }, [h('span', { text: outline.parts[place] })]),
				place === value.after ? block : null,
			]).filter(Boolean);
		}
		function outlinePanel(value) {
			const { outline } = COPY.settings;
			const held = ['after', 'show'].map(name => {
				const input = h('input', { type: 'hidden', name: `rs-setting-${name}` });
				input.value = value[name];
				return input;
			});
			return [
				...held,
				h('ul', { className: 'rs-outline', 'aria-label': outline.listLabel }, outlineList(value)),
				...Object.entries(CLAIMS).map(([name, part]) => h('fieldset', { className: 'rs-claim' }, [
					h('legend', { text: outline.ifNo(outline.parts[part]) }),
					h('div', { className: 'rs-choices' }, ['say', 'omit'].map(option => {
						const radio = h('input', { type: 'radio', name: `rs-setting-${name}`, value: option });
						radio.checked = option === value[name];
						return h('label', {}, [radio, h('span', { text: optionText('outline', option) })]);
					})),
					h('p', { className: 'rs-hint', 'data-claim-shows': name }),
				])),
			];
		}
		// Moves the block, or takes it out or puts it back. A button redrawn
		// or no longer usable hands its focus to the nearest one that is.
		function changeOutline(act) {
			const { outline } = COPY.settings;
			const places = Object.keys(outline.parts);
			const [after] = inputsOf('after');
			const [show] = inputsOf('show');
			if (act === 'toggle-block') show.value = show.value === 'yes' ? 'no' : 'yes';
			else after.value = places[places.indexOf(after.value) + (act === 'move-up' ? -1 : 1)] || after.value;
			find('.rs-outline').replaceChildren(...outlineList({ after: after.value, show: show.value }));
			focusOn(find(`.rs-outline [data-act="${act}"]:not([disabled])`) || find('.rs-outline button:not([disabled])'), { preventScroll: true });
			takeSetting();
			const part = outline.parts[after.value];
			say(show.value === 'no' ? outline.removed : act === 'toggle-block' ? outline.restored(part) : outline.moved(part));
		}

		function settingPanel() {
			const { id, fields, value } = settingOf(choosing);
			let dirty = false;
			const drawn = id === 'outline' ? outlinePanel(value) : id === 'peopleContent' ? [kindRows(fields, value, waiting => { dirty = waiting; })] : fields.map(({ name, type, options }) => {
				const named = `rs-setting-${name}`;
				if (type === 'choice') {
					return h('div', { className: 'rs-choices' }, options.map(option => {
						const radio = h('input', { type: 'radio', name: named, value: option });
						radio.checked = option === value[name];
						return h('label', {}, [radio, h('span', { text: optionText(id, option) })]);
					}));
				}
				if (type === 'flag') {
					const box = h('input', { type: 'checkbox', name: named });
					box.checked = value[name] === true;
					return h('label', { className: 'rs-choice' }, [box, h('span', { text: COPY.settings.fields[id][name] })]);
				}
				const note = type === 'email' ? h('p', { className: 'rs-error', id: `${named}-error` }) : null;
				const input = h('input', Object.assign({ type: type === 'email' ? 'email' : 'text', id: named, name: named, autocomplete: 'off' }, note ? { 'aria-describedby': note.id } : {}));
				input.value = value[name];
				input.addEventListener('input', () => {
					dirty = true;
					if (note) { note.textContent = ''; input.removeAttribute('aria-invalid'); }
				});
				input.addEventListener('change', () => { dirty = false; });
				return h('div', { className: 'form-group pw-field' }, [h('label', { for: named, text: COPY.settings.fields[id][name] }), note, input]);
			});
			flush = () => { if (dirty) { dirty = false; takeSetting(); } };
			return [
				h('div', { className: 'rs-spread' }, [h('strong', { text: COPY.settings.names[id] }), h('span', { className: 'rs-hint rs-left' })]),
				h('fieldset', {}, [
					h('legend', { tabindex: '-1', className: 'rs-ask', text: COPY.settings.asks[id] }),
					...drawn,
					id === 'grouping' ? h('p', { className: 'rs-hint rs-forced', text: COPY.settings.severityForced }) : null,
				]),
				h('div', { className: 'rs-row rs-actions' }, [button('next-setting', COPY.settings.next, 'primary'), button('keep-rest', COPY.settings.skip, 'ghost')]),
				problemNote(),
				withTeam() ? h('div', { className: 'rs-row' }, [shareButton()]) : null,
			];
		}
		// What the panel holds: { value }, or { error } naming its first
		// field that can't be stored.
		function chosenHere() {
			const answer = {};
			const { fields } = settingOf(choosing);
			fields.forEach(({ name, type }) => {
				const inputs = inputsOf(name);
				answer[name] = type === 'flag' ? inputs[0].checked : type === 'choice' && inputs[0].type !== 'hidden' ? (inputs.find(input => input.checked) || {}).value : inputs[0].value;
			});
			return Choices.checkAnswer(choosing, answer, fields);
		}
		// Takes in a change as it is made. An address that isn't whole yet is
		// left for Next to report.
		function takeSetting() {
			const { value } = chosenHere();
			if (!value) return;
			state = Setup.withSetting(state, choosing, Object.assign({}, state.settings[choosing], value));
			keep();
			if (!compose()) { render(); return; }
			const here = doc.activeElement;
			holding(() => (narrow() ? here : null), drawSheet);
			refreshSetting();
			say(COPY.settings.saved(COPY.settings.names[choosing]));
		}
		function refreshSetting() {
			const { id, value } = settingOf(choosing);
			const left = openSettings();
			find('.rs-left').textContent = left.length ? COPY.settings.left(left.length) : '';
			find('[data-act="next-setting"]').textContent = nextSetting(id) ? COPY.settings.next : COPY.settings.last;
			find('[data-act="keep-rest"]').hidden = !left.some(setting => setting.id !== id);
			if (id === 'grouping') {
				inputsOf('severity')[0].checked = value.severity;
				find('.rs-forced').hidden = value.by !== 'severity';
			}
			const required = inputsOf('required')[0];
			if (required && Object.hasOwn(value, 'show')) {
				required.checked = value.required;
				required.closest('label').hidden = value.show === 'none';
			}
			if (id === 'outline') {
				Object.entries(CLAIMS).forEach(([name, part]) => {
					find(`[data-claim-shows="${name}"]`).textContent = value[name] === 'omit'
						? COPY.settings.outline.showsNothing : COPY.settings.outline.willShow(view.FettleStatementHTML.CLAIM_NONE[part]);
				});
			}
			const sameDepartment = id === 'testers' && inputsOf('sameDepartment')[0];
			if (sameDepartment) sameDepartment.closest('label').hidden = !value.second;
		}
		// Stores the setting on screen; false where its address needs changing.
		function settled() {
			const { value, error } = chosenHere();
			const input = error && find(`#rs-setting-${error}`);
			if (input) {
				const line = choosing === 'peopleContent';
				if (line) openKind(error, true);
				find(`#rs-setting-${error}-error`).textContent = line ? COPY.settings.lineInvalid : COPY.settings.emailInvalid;
				input.setAttribute('aria-invalid', 'true');
				input.focus();
				return false;
			}
			// A setup file can hold a choice that isn't offered here; it stays.
			if (!value) return true;
			state = Setup.withSetting(state, choosing, Object.assign({}, state.settings[choosing], value));
			keep();
			if (compose()) return true;
			render();
			return false;
		}
		function goOn(setting) {
			if (setting) { ask(null, setting); return; }
			reviewing = false;
			ask(Setup.nextOpen(made.questions, '') || null);
		}
		// Takes every setting left open as it stands. One can bring another
		// into play, so it goes round until none is open.
		function keepRest() {
			if (!settled()) return;
			for (let open = openSettings(); open.length; open = openSettings()) {
				open.forEach(({ id, fields, value }) => {
					const shown = Object.fromEntries(fields.map(({ name }) => [name, value[name]]));
					state = Setup.withSetting(state, id, Object.assign({}, state.settings[id], shown));
				});
				if (!compose()) { render(); return; }
			}
			keep();
			goOn(null);
		}

		function answer(choice) {
			if (!asked || state.step !== 'check') return;
			const text = find('#rs-text').value;
			const given = choice === null ? null : choice === 'text' ? (text.trim() ? { choice, text } : null) : { choice };
			if (choice === 'text' && JSON.stringify(given) === JSON.stringify(asked.answer || null)) { refreshPanel(); return; }
			if (choice !== 'text') typed.delete(asked.id);
			state = Setup.withAnswer(state, asked, given);
			keep();
			if (!compose()) { render(); return; }
			asked = made.questions.find(question => question.id === asked.id) || Object.assign({}, asked, { answer: given, paths: [] });
			holding(() => (narrow() ? find('input[name="rs-answer"]:checked') : find('.rs-mark')), drawSheet);
			refreshPanel();
			say(COPY.check.updated(openCount()));
		}

		function ask(question, setting) {
			asked = question || null;
			choosing = !asked && setting ? setting.id : null;
			if (help.status === 'done') help.message = '';
			state = Setup.withCurrent(state, asked ? asked.id : choosing ? `setting:${choosing}` : null);
			keep();
			drawSheet();
			drawPanel();
			const target = find('.rs-ask');
			if (narrow()) { focusOn(target); return; }
			focusOn(target, { preventScroll: true });
			showMarked(false);
		}

		function redo(next) {
			state = next;
			keep();
			if (!compose()) { render(); return; }
			settle();
			ask(asked, choosing && settingOf(choosing));
		}

		// ---- check: headings ----

		const changeButton = key => Array.from(main.querySelectorAll('[data-act="change"]')).find(node => node.dataset.heading === key);

		function editHeading(key) {
			const entry = made.headings.find(heading => heading.key === key);
			if (!entry) return;
			editing = key;
			flush = () => {};
			const panel = find('.rs-question');
			const input = h('input', { type: 'text', id: 'rs-heading', value: entry.heading, 'aria-describedby': 'rs-heading-error', autocomplete: 'off' });
			const error = h('p', { className: 'rs-error', id: 'rs-heading-error' });
			const form = h('form', { className: 'rs-stack', novalidate: true }, [
				h('h2', { text: COPY.check.editHeading }),
				h('div', { className: 'form-group pw-field' }, [h('label', { for: 'rs-heading', text: COPY.check.editLabel }), error, input]),
				h('div', { className: 'rs-row' }, [h('button', { type: 'submit', className: 'btn btn-primary', text: COPY.check.apply }), button('cancel-heading', COPY.check.cancel)]),
			]);
			form.addEventListener('submit', event => {
				event.preventDefault();
				if (!input.value.trim()) {
					error.textContent = COPY.check.enterHeading;
					input.setAttribute('aria-invalid', 'true');
					input.focus();
					return;
				}
				state = Setup.withHeading(state, key, input.value);
				keep();
				if (!compose()) { editing = null; render(); return; }
				stopEditing();
				say(COPY.check.headingChanged);
			});
			panel.replaceChildren(form);
			if (narrow()) changeButton(key).parentNode.after(panel);
			focusOn(input);
			input.select();
		}

		async function cancelHeading() {
			const pending = unsavedInput();
			if (pending && !await discard(pending)) return;
			stopEditing();
		}

		function stopEditing() {
			const key = editing;
			editing = null;
			find('.rs-cols').append(find('.rs-question'));
			if (asked) asked = made.questions.find(question => question.id === asked.id) || asked;
			drawSheet();
			drawPanel();
			const change = changeButton(key);
			if (change && change.closest('.rs-part')) change.closest('.rs-part').open = true;
			focusOn(change || find('.rs-ask'));
			takeArrived();
		}

		// ---- check: the screen ----

		function checkScreen() {
			const top = h('div', { className: 'rs-spread' }, [h('h1', { className: 'pw-heading', tabindex: '-1', text: COPY.check.heading }), button('back', COPY.check.back)]);
			if (!made) return h('section', { className: 'pw-card' }, [top, h('p', { className: 'pw-callout', role: 'alert', text: COPY.check.failed })]);
			return h('div', { className: 'rs-check' }, [
				top,
				h('p', { className: 'rs-hint', text: made.headings.some(entry => entry.fixed) ? COPY.check.introHeadings : COPY.check.intro }),
				notKeptNote(),
				h('div', { className: 'rs-jump' }, [button('jump', COPY.check.jump)]),
				h('div', { className: 'rs-cols' }, [
					h('article', { className: 'pw-card rs-sheet', 'aria-label': COPY.check.sheetLabel }),
					h('aside', { className: 'pw-card rs-question', 'aria-label': COPY.check.panelLabel }),
				]),
				made.notes.length ? h('details', { className: 'rs-notes' }, [
					h('summary', { text: COPY.check.notesSummary }),
					h('ul', {}, made.notes.map(note => h('li', { text: COPY.noteAt(COPY.notes[note.id] || note.id, passage(note.at)) }))),
				]) : null,
			]);
		}

		// ---- finish ----

		// An answer given while the format is being saved would not be in it.
		function hold(on) {
			saving = on;
			find('.rs-question fieldset')?.toggleAttribute('disabled', on);
			if (on) main.setAttribute('aria-busy', 'true');
			else main.removeAttribute('aria-busy');
			closeButton.disabled = on;
		}

		function problem(message) {
			hold(false);
			const note = find('.rs-problem');
			note.textContent = message;
			note.hidden = false;
			note.focus();
		}

		// The setup the sample shows, with any drafted format in it.
		function setupToSave() {
			const next = Object.assign({}, choices.setup);
			if (next.modules) next.modules = Object.assign({}, next.modules, { report: true });
			if (!next.name) next.name = made.document ? made.document.label : COPY.formatName;
			return made.document ? Wizard.withOwnReportKit(next, made.document, content) : { ok: true, state: next };
		}

		async function finish(sharing = false) {
			if (saving || host.refuseWhilePractising()) return;
			stopHelp();
			drawHelp();
			hold(true);
			say(COPY.finish.saving);
			try {
				await save(sharing);
			} catch (_) {
				problem(COPY.finish.failedStorage);
			}
		}

		async function save(sharing) {
			const built = setupToSave();
			if (!built.ok) { problem(COPY.finish.failedFormat((built.errors || []).join(' '))); return; }

			const store = sharing ? null : host.templateStore;
			const before = store ? await store.get() : null;
			let template = null;
			let gaps = [];
			const word = Setup.wordTemplate(state);
			const imported = built.state.wordTemplate;
			if (word || imported) {
				let result;
				try {
					template = word ? Setup.wordTemplateFor(state, engine) : {
						name: imported.name, mapping: imported.mapping,
						bytes: Uint8Array.from(view.atob(imported.data), byte => byte.charCodeAt(0)),
					};
					result = await KeyCheck.settle(() => Generate.keepTemplate(view, store, template));
				} catch (_) {
					result = { ok: false, errors: [] };
				}
				if (!result.ok) { problem(COPY.finish.failedTemplate(result.errors.map(error => error.message).join(' '))); return; }
				if (!sharing && !result.kept) { problem(COPY.finish.failedTemplateStorage); return; }
				const words = template.gaps || {};
				template = result.record;
				gaps = Object.entries(result.mapping.fields).filter(([, field]) => !field).map(([name]) => words[name] || name);
			}
			if (sharing) {
				hold(false);
				openMaker(built.state, template);
				return;
			}
			const saved = Wizard.saveLocalSetup(built.state, storage, { reportContent: content });
			if (!saved.ok) {
				// The format and the template change together or not at all.
				if (template && !await (before ? store.put(before) : store.remove())) {
					problem(COPY.finish.failedRestore);
					return;
				}
				problem(saved.code === 'storage' ? COPY.finish.failedStorage : COPY.finish.failedFormat((saved.problems || []).flatMap(entry => entry.errors || []).join(' ')));
				return;
			}
			hold(false);
			const { id, own } = built.state.reportKit;
			finished = { id: own ? own.id : id, setup: built.state, template, kept: before, gaps, from: state };
			applied = true;
			const audit = host.openAudit();
			pendingAuditFormat = audit.hasContent && !audit.canAdd;
			if (!audit.hasContent) host.useFormat(finished.id);
			state = Setup.withStep(state, 'finish');
			keep();
			show();
		}

		// What a setting is set to, in the words its question gives.
		function settingText({ id, fields, value }) {
			if (id === 'organisation') return [value.name, value.email].filter(Boolean).join(', ') || COPY.settings.notGiven;
			if (id === 'parts') {
				const count = fields.filter(({ name }) => value[name]).length;
				return count === fields.length ? COPY.settings.all : COPY.settings.partsOf(count, fields.length);
			}
			if (id === 'testers') return [value.name, withTeam() ? value.second ? COPY.settings.twoTesters : COPY.settings.oneTester : ''].filter(Boolean).join(', ') || COPY.settings.notGiven;
			if (id === 'peopleContent') return view.AuditQuestionBank.contentKinds.every(kind => value[kind.id] === kind.line) ? COPY.settings.fettleWording : COPY.settings.ownWording;
			if (id === 'outline') {
				const { outline } = COPY.settings;
				return value.show === 'no' ? outline.removed : outline.placed(outline.parts[value.after]);
			}
			return optionText(id, value[fields[0].name]);
		}
		const settingRows = () => h('details', { className: 'rs-line' }, [
			h('summary', { text: COPY.settings.listHeading }),
			h('p', { className: 'rs-hint', text: COPY.settings.listHint }),
			h('ul', { className: 'rs-settings' }, choices.settings.map(setting => {
				const name = COPY.settings.names[setting.id];
				return h('li', { className: 'rs-spread' }, [
					h('span', {}, [h('strong', { text: name }), h('span', { className: 'rs-open-ask', text: settingText(setting) })]),
					button('review-setting', COPY.finish.review, 'ghost', { 'data-setting': setting.id, 'aria-label': COPY.finish.reviewLabel(name) }),
				]);
			})),
		]);

		function finishScreen() {
			const open = made.questions.filter(question => !question.answer);
			const given = made.questions.filter(byAi).length;
			const audit = host.openAudit();
			const blocked = audit.hasContent && !audit.canAdd;
			const rows = h('ul', { className: 'rs-open' }, open.map(question => h('li', { className: 'rs-spread' }, [
				h('span', {}, [h('strong', { text: partName(question) }), h('span', { className: 'rs-open-ask', text: asks(question) })]),
				button('review', COPY.finish.review, 'ghost', { 'data-question': question.id, 'aria-label': COPY.finish.reviewLabel(partName(question)) }),
			])));
			const checkbox = h('input', { type: 'checkbox', id: 'rs-open-audit' });
			checkbox.checked = pendingAuditFormat;
			checkbox.addEventListener('change', () => { pendingAuditFormat = checkbox.checked; });
			return h('section', { className: 'pw-card' }, [
				h('div', { className: 'rs-spread' }, [h('h1', { className: 'pw-heading', tabindex: '-1', text: COPY.finish.heading }), button('sample', COPY.finish.back)]),
				h('p', { text: finished.template ? COPY.finish.withTemplate : finished.kept ? COPY.finish.withKeptTemplate(finished.kept.name) : COPY.finish.withoutTemplate }),
				audit.hasContent ? h('label', { className: 'rs-choice' }, [checkbox, h('span', { text: COPY.finish.useOpenAudit })]) : null,
				h('div', { className: 'rs-row' }, [
					blocked ? button('close', COPY.finish.done, 'primary') : button('start', COPY.finish.start, 'primary'),
					shareButton(),
				]),
				problemNote(),
				given ? h('div', { className: 'rs-line rs-spread' }, [h('p', { text: COPY.ai.given(given) }), button('review-ai', COPY.ai.review, 'ghost')]) : null,
				open.length ? h('div', { className: 'rs-line rs-stack' }, [
					h('h2', { text: COPY.finish.openHeading }),
					h('p', { text: COPY.finish.openText }),
					open.length > OPEN_PARTS_SHOWN ? h('details', {}, [h('summary', { text: COPY.check.openCount(open.length) }), rows]) : rows,
				]) : null,
				finished.gaps.length ? h('div', { className: 'rs-line rs-stack' }, [
					h('h2', { text: COPY.finish.fieldsHeading }),
					h('p', { text: COPY.finish.fieldsText }),
					h('ul', {}, finished.gaps.map(words => h('li', { text: words }))),
				]) : null,
				choices.settings.length ? settingRows() : null,
			]);
		}

		function openMaker(setup, template) {
			let next = setup;
			if (template) {
				const added = Wizard.withWordTemplate(next, { name: template.name, data: toBase64(view, template.bytes), mapping: template.mapping });
				if (!added.ok) { problem(COPY.finish.failedFormat('')); return; }
				next = added.state;
			}
			const source = Setup.wordTemplate(state);
			const contact = source?.looksLike === 'template' && view.FettleReportDraft.isBlank(source.outline) ? Choices.templateContact(source.outline) : '';
			maker = TeamPack.makePack(next, {
				host,
				contact,
				onBack: async changed => {
					if (changed && !await discard(COPY.discard.pack)) return;
					maker = null;
					show();
					focusOn(find('[data-act="pack"]'));
				},
				onDone: () => leave(null, true),
			});
			main.replaceChildren(maker);
			overlay.scrollTop = 0;
			closeButton.focus();
		}

		function share() {
			if (!withTeam()) return;
			if (state.step === 'finish') openMaker(finished.setup, finished.template);
			else if (!choosing || settled()) finish(true);
		}

		async function backToFiles() {
			const pending = unsavedInput();
			if (pending && !await discard(pending)) return;
			state = Setup.withStep(state, 'upload');
			keep();
			show();
		}

		// ---- drawing and acting ----

		function render() {
			editing = null;
			flush = () => {};
			if (askingTeam) { main.replaceChildren(teamScreen()); return; }
			if (held) { main.replaceChildren(heldScreen()); return; }
			if (state.step !== 'upload' && !made) compose();
			if (state.step === 'finish' && (!finished || !made)) state = Setup.withStep(state, 'check');
			main.replaceChildren(state.step === 'upload' ? uploadScreen() : state.step === 'check' ? checkScreen() : finishScreen());
			if (state.step !== 'check' || !made) return;
			if (!reviewing) settle();
			drawSheet();
			drawPanel();
		}
		// A new screen starts at its heading.
		function show() {
			if (!askingTeam && !held && state.step === 'check') compose();
			render();
			overlay.scrollTop = 0;
			focusOn(find('.pw-heading'));
		}

		function toQuestion(id) {
			reviewing = false;
			state = Setup.withStep(Setup.withCurrent(state, id), 'check');
			keep();
			show();
			focusOn(find('.rs-ask'));
		}

		const ACTIONS = {
			close: () => leave(),
			choose: () => find('input[type="file"]').click(),
			remove: node => removeFile(node.dataset.file),
			check: goToCheck,
			'without-files': () => { state = Setup.withOwn(state, true); goToCheck(); },
			'fettle-format': () => { state = Setup.withOwn(state, 'fettle'); goToCheck(); },
			revise: () => { held = ''; revising = true; startFrom(); state = Setup.create(); show(); takeFirstFile(); },
			colleague: () => leave(() => host.openTeamPack({ reload: applied })),
			back: backToFiles,
			jump: () => focusOn(find('.rs-ask') || find('.rs-question input')),
			'show-part': () => showMarked(true),
			next: () => {
				if (byAi(asked)) {
					state = Setup.withAnswer(state, asked, { choice: asked.answer.choice });
					keep();
					if (!compose()) { render(); return; }
					asked = made.questions.find(question => question.id === asked.id) || asked;
				}
				const { question, setting, round } = onward();
				if (reviewing === 'ai' ? !question || !byAi(question) : round && !(setting && reviewing)) reviewing = false;
				if (setting) { ask(null, setting); return; }
				// A question left open with no other open comes round again
				// only when the person asks for it.
				if (!question && !asked.answer) { say(COPY.check.onlyOneLeft); focusOn(find('[data-act="finish"]')); return; }
				ask(question);
			},
			clear: () => {
				typed.delete(asked.id);
				main.querySelectorAll('input[name="rs-answer"]').forEach(radio => { radio.checked = false; });
				find('#rs-text').value = '';
				answer(null);
				focusOn(find('.rs-ask'), { preventScroll: true });
			},
			split: () => redo(Setup.withSplit(state, asked)),
			together: () => redo(Setup.withoutSplit(state, asked.key)),
			'review-answers': () => { reviewing = 'all'; ask(made.questions[0] || null, choices.settings[0]); },
			'next-setting': () => { const id = choosing; if (settled()) goOn(nextSetting(id)); },
			'keep-rest': keepRest,
			'edit-kind': node => {
				const open = node.getAttribute('aria-expanded') !== 'true';
				openKind(node.dataset.kind, open);
				if (open) focusOn(find(`#rs-setting-${node.dataset.kind}`));
			},
			'move-up': () => changeOutline('move-up'),
			'move-down': () => changeOutline('move-down'),
			'toggle-block': () => changeOutline('toggle-block'),
			'review-ai': () => {
				const first = made.questions.find(byAi);
				if (state.step === 'check') { reviewing = 'ai'; ask(first); return; }
				toQuestion(first.id);
				reviewing = 'ai';
			},
			'use-suggestion': () => {
				const radio = find(`input[name="rs-answer"][value="${asked.suggestion.choice}"]`);
				radio.checked = true;
				answer(radio.value);
				focusOn(find('[data-act="next"]'), { preventScroll: true });
			},
			'stop-reading': () => { stopped = true; },
			'ask-help': () => seekHelp(),
			'cancel-help': () => { stopHelp(); drawHelp(); say(COPY.ai.cancelled); },
			'ai-on': () => { host.ai.turnOn(feature()); helpChanged(); },
			'ai-settings': () => host.ai.openSettings(helpChanged),
			change: node => editHeading(node.dataset.heading),
			'cancel-heading': cancelHeading,
			finish: () => finish(),
			sample: () => { state = Setup.withStep(state, 'check'); keep(); show(); },
			start: () => leave(() => host.startAudit()),
			pack: share,
			review: node => toQuestion(node.dataset.question),
			'review-setting': node => toQuestion(`setting:${node.dataset.setting}`),
		};
		overlay.addEventListener('click', event => {
			const node = event.target.closest ? event.target.closest('[data-act]') : null;
			if (!node || !overlay.contains(node) || saving || leaving || !has(ACTIONS, node.dataset.act)) return;
			if (node.dataset.act !== 'clear') flush();
			ACTIONS[node.dataset.act](node);
		});
		main.addEventListener('submit', event => {
			if (!askingTeam || !event.target.closest('.rs-start')) return;
			event.preventDefault();
			continueTeam();
		});
		main.addEventListener('change', event => {
			const node = event.target;
			if (node.matches('select[data-file]')) {
				stopHelp();
				state = Setup.withKind(state, node.dataset.file, node.value);
				keep();
				render();
				focusOn(find(`select[data-file="${node.dataset.file}"]`));
				say(COPY.upload.kindChanged(COPY.upload.kinds[node.value]));
			} else if (node.name === 'rs-answer') {
				answer(node.value);
			} else if (node.name === 'rs-team') {
				teamChoice = node.value;
				find('[data-team-folder]').hidden = teamChoice !== 'team';
			} else if (/^rs-setting-/.test(node.name)) {
				takeSetting();
			}
		});

		// A file dropped anywhere is taken where files are wanted, and never
		// opened by the browser in place of the Workbench.
		const carriesFiles = event => !!event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files');
		const wanting = () => !askingTeam && !held && !maker && state.step === 'upload' && !reading && !leaving;
		const highlight = on => { const drop = find('.rs-drop'); if (drop) drop.classList.toggle('is-active', on); };
		['dragenter', 'dragover'].forEach(type => overlay.addEventListener(type, event => {
			if (!carriesFiles(event)) return;
			event.preventDefault();
			if (maker?.contains(event.target)) return;
			event.dataTransfer.dropEffect = wanting() ? 'copy' : 'none';
			highlight(wanting());
		}));
		overlay.addEventListener('dragleave', event => { if (!event.relatedTarget || !overlay.contains(event.relatedTarget)) highlight(false); });
		overlay.addEventListener('drop', event => {
			if (!carriesFiles(event)) return;
			event.preventDefault();
			highlight(false);
			if (wanting()) addFiles(Array.from(event.dataTransfer.files || []));
		});

		overlay.addEventListener('modal-closed', stopHelp);
		doc.body.appendChild(overlay);
		render();
		host.openModal(overlay, '.pw-heading', { returnFocus: host.returnFocus || null });
		// The stored copy still holds the key until the draft is written again.
		if (keyDropped) keep();
		takeFirstFile();
		return overlay;
	}

	return Object.freeze({ open, choiceLabel });
}));
