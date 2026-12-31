/* Auditpad Scanner organisation packs on Settings › My setup.

   WorkbenchPackTrust opens the pack with the shared verifier. The Scanner
   rejects changes to a publisher's key and keeps trust in extension storage.
   The Scanner uses two of the pack's layers: its question
   packs, which reword, add and remove checks, and its organisation AI
   settings. Each is checked here with the validator the Scanner already
   runs for that layer, so a pack the Scanner would only half apply is
   refused whole and nothing is stored. From its profile layers the Scanner
   takes only the assistive technologies, which the Guided matrix offers:
   a name outside the question bank's list is dropped, never a reason to
   refuse the pack.

   The stored record holds the pack's name, its provenance record, the
   two layers and the assistive technologies. A pack whose revision is
   not higher than the one in use from the same publisher may still be
   loaded, so a rollback needs no new revision; the outcome names the
   revision it would replace, so the panel can ask first. Revisions of different
   publishers are unrelated numbers and are not compared.

   Opening uses the supplied WebCrypto, fetch and confirmation functions.
   UMD: browser global `ScannerOrganisationPack`, module in Node
   (extension/tests/smoke_organisation_pack.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-team-bundle.js'), require('./workbench-pack-trust.js'), require('./workbench-question-pack.js'), require('./workbench-ai-style.js'), require('./question-bank.js'));
	} else {
		root.ScannerOrganisationPack = factory(root.WorkbenchTeamBundle, root.WorkbenchPackTrust, root.WorkbenchQuestionPack, root.WorkbenchAiStyle, root.AuditQuestionBank);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TeamBundle, PackTrust, QuestionPack, AiStyle, Bank) {
	'use strict';

	// Fallback is available only when the publisher gave no authoritative answer.
	const KEY_FILE_CODES = Object.freeze(['key-file-unreachable', 'key-file-invalid', 'key-file-other-publisher', 'chosen-key-mismatch']);

	/* Whether a refused open should offer a key file the person chooses. A
	   chosen key file that does not list the pack's key is the wrong file,
	   the same as one whose key does not verify the pack. */
	function offersKeyFile(outcome) {
		if (!outcome || outcome.keyRoute === 'publisher') return false;
		if (KEY_FILE_CODES.includes(outcome.code)) return true;
		return outcome.code === 'key-not-listed' && outcome.keyRoute === 'chosen';
	}
	// Where the record of the pack in use lives in extension storage. The
	// panel writes it; every reader checks it with normaliseRecord.
	const STORAGE_KEY = 'organisationPack';
	// The organisation prompt versions this device has already used, kept
	// apart from the auditor's AI settings so removing those never lets an
	// older prompt back in. The panel writes it; the worker only reads it.
	const PROMPT_VERSIONS_KEY = 'aiPromptVersionsSeen';

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	function questionDocuments(bundle) {
		return Array.isArray(bundle && bundle.questionPacks) ? bundle.questionPacks.filter(isObject) : [];
	}

	// Profile layers from least to most specific, the order the Workbench
	// composes them in.
	const PROFILE_LAYER_ORDER = Object.freeze(['jurisdiction', 'organisation', 'audit']);

	/* The names in `list` that Auditpad offers, once each, in the question
	   bank's order. */
	function knownAssistiveTechnologies(list) {
		const named = new Set(Array.isArray(list) ? list : []);
		return Bank.ASSISTIVE_TECHNOLOGIES.filter(name => named.has(name));
	}

	/* The assistive technologies the pack's profile layers name: the most
	   specific layer that sets the list decides it, as in the Workbench. */
	function packAssistiveTechnologies(bundle) {
		const layers = Array.isArray(bundle && bundle.profileLayers) ? bundle.profileLayers.filter(isObject) : [];
		let named = [];
		PROFILE_LAYER_ORDER.forEach(layer => {
			layers.filter(document => document.layer === layer).forEach(document => {
				const values = isObject(document.values) ? document.values : {};
				if (Array.isArray(values.assistiveTechnologies) && values.assistiveTechnologies.length) named = values.assistiveTechnologies;
			});
		});
		return knownAssistiveTechnologies(named);
	}

	/* A stored record, checked and copied with only its known fields; null
	   when it is not one. */
	function normaliseRecord(value) {
		if (!isObject(value)) return null;
		const provenance = TeamBundle.normaliseProvenance(value.provenance);
		if (!provenance) return null;
		const name = typeof value.name === 'string' && value.name.trim() ? value.name.slice(0, TeamBundle.NAME_MAX) : provenance.publisher;
		return {
			name,
			provenance,
			questionPacks: Array.isArray(value.questionPacks) ? value.questionPacks.filter(isObject) : [],
			aiOrganisation: isObject(value.aiOrganisation) ? value.aiOrganisation : null,
			assistiveTechnologies: knownAssistiveTechnologies(value.assistiveTechnologies),
		};
	}

	/* The question pack documents loaded on the Organisation page: those of
	   `record`, the stored signed pack, while it is one, else the one
	   imported question pack. A stored record that fails its check applies
	   nothing, so every surface composes what the panel shows. */
	function importedDocuments(record, questionPack) {
		const pack = normaliseRecord(record);
		if (pack) return pack.questionPacks;
		return isObject(questionPack) ? [questionPack] : [];
	}

	/* The revision a newly opened pack replaces, by the verifier's rule,
	   given the stored record of the pack in use. */
	function replacedRevision(installed, provenance) {
		const record = normaliseRecord(installed);
		return TeamBundle.replacedRevision(record && record.provenance, provenance);
	}

	/* The organisation AI settings in force: managed policy where it sets
	   any, else the AI settings of `record`, the pack in use. `aiScanner` is
	   ScannerAiScanner and `storage` is chrome.storage. Resolves to
	   { state, seen }: the outcome of ScannerAiScanner.organisationInForce
	   and the prompt versions it was judged against. A surface that keeps
	   the record of versions writes state.seen back when it differs. */
	async function aiSettingsInForce(aiScanner, storage, record, stored) {
		let held = stored;
		if (!held) {
			try { held = await storage.local.get(PROMPT_VERSIONS_KEY); }
			catch (error) { held = null; }
		}
		const seen = held && held[PROMPT_VERSIONS_KEY];
		const managed = aiScanner.organisationFromManaged(await aiScanner.readManagedPolicy(storage), seen);
		const pack = normaliseRecord(record);
		return { state: aiScanner.organisationInForce(managed, pack ? pack.aiOrganisation : null, seen), seen };
	}

	/* The layers the Scanner uses, through the validators it runs for each. */
	function checkLayers(bundle) {
		const questions = questionDocuments(bundle);
		const ai = isObject(bundle.aiOrganisation) ? bundle.aiOrganisation : null;
		const assistiveTechnologies = packAssistiveTechnologies(bundle);
		if (!questions.length && !ai && !assistiveTechnologies.length) return { ok: false, code: 'nothing-for-scanner' };
		const errors = [];
		if (questions.length) {
			const composed = QuestionPack.composeQuestionPacks(questions);
			if (!composed.ok) composed.errors.forEach(message => errors.push(`question packs: ${message}`));
		}
		if (ai) {
			const checked = AiStyle.validateOrganisationDocument(ai);
			if (!checked.ok) checked.errors.forEach(message => errors.push(`organisation AI settings: ${message}`));
		}
		return errors.length ? { ok: false, code: 'invalid-bundle', errors } : { ok: true, questions, ai, assistiveTechnologies };
	}

	/* Open against a snapshot of extension storage. keysToStore checks the
	   review against the latest keys and stages the update for the same
	   storage write as the pack. `saveKeys(update)` stores what `update`
	   makes of the keys now in extension storage, so what the publisher's
	   website said is kept even when the pack is refused. */
	async function openPack(value, options) {
		const opts = options || {};
		const installed = normaliseRecord(opts.installed);
		let keys = opts.rememberedKeys ?? null;
		let readOnly = false;
		let layers;
		async function withKeys(task) {
			if (typeof opts.saveKeys !== 'function') return task();
			let latest = keys;
			try {
				let result;
				await opts.saveKeys(stored => {
					keys = latest = stored ?? null;
					result = task();
					return keys;
				});
				return result;
			} catch (error) {
				// Answers as the task does when nothing can be saved.
				keys = latest;
				readOnly = true;
				try { return task(); } finally { readOnly = false; }
			}
		}
		const opened = await PackTrust.open(value, {
			subtle: opts.subtle,
			fetch: opts.fetch,
			keyFile: opts.keyFile,
			fettleVersion: opts.fettleVersion,
			source: TeamBundle.SOURCES.includes(opts.source) ? opts.source : 'file',
			now: opts.now,
			storage: {
				getItem: () => keys,
				setItem(_key, value) {
					if (readOnly) throw new Error('The keys could not be saved');
					keys = value;
				},
			},
			withKeys,
			inUse: installed?.provenance,
			rejectKeyChange: true,
			confirmCode: opts.confirmCode,
			check(pack) {
				const { publisher, revision } = pack.provenance;
				if (opts.expected && (publisher !== opts.expected.publisher.toLowerCase() || revision !== opts.expected.revision)) {
					return { ok: false, code: 'not-offered' };
				}
				layers = checkLayers(pack.bundle);
				return layers.ok ? null : Object.assign({ publisher }, layers);
			},
		});
		if (!opened.ok) return opened;
		const record = {
			name: opened.bundle.name,
			provenance: opened.provenance,
			questionPacks: layers.questions,
			aiOrganisation: layers.ai,
			assistiveTechnologies: layers.assistiveTechnologies,
		};
		return {
			ok: true,
			bundle: opened.bundle,
			provenance: opened.provenance,
			record,
			replacedRevision: replacedRevision(installed, opened.provenance),
			previousPublisher: installed && installed.provenance.publisher !== opened.provenance.publisher ? installed.provenance.publisher : '',
			keysToStore(latest) {
				keys = latest ?? null;
				return opened.remember() ? keys : null;
			},
		};
	}

	/* Whether a parsed file is a signed pack, an unsigned organisation pack,
	   or neither (a question pack, say). */
	function fileKind(parsed) {
		if (!isObject(parsed)) return '';
		if (parsed.format === TeamBundle.SIGNED_FORMAT) return 'signed';
		if (parsed.format === TeamBundle.BUNDLE_FORMAT) return 'unsigned';
		return '';
	}

	return Object.freeze({
		KEY_FILE_CODES,
		PROMPT_VERSIONS_KEY,
		STORAGE_KEY,
		aiServiceHost: TeamBundle.aiServiceHost,
		aiSettingsInForce,
		checkLayers,
		fileKind,
		importedDocuments,
		normaliseRecord,
		offersKeyFile,
		openPack,
		replacedRevision,
	});
}));
