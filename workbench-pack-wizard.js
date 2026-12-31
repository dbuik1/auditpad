/* The writer of setups and packs: what an organisation's setup holds while
   report setup builds it, and the documents and bundle it becomes.

   The functions that change a setup are pure and return a new state; the
   page owns the only copy. No word a person reads is made here: checks
   return codes and counts, and the page turns them into WorkbenchCopy text.

   The documents are checked by the same validators the Workbench runs
   when it loads a pack, so a pack saved here is one staff can load. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(
			require('./question-bank.js'),
			require('./workbench-profile.js'),
			require('./workbench-question-pack.js'),
			require('./workbench-pack-editor.js'),
			require('./workbench-ai-style.js'),
			require('./workbench-team-bundle.js'),
			require('./workbench-pack-example.js'),
			require('./workbench-key-check.js'));
	} else {
		root.WorkbenchPackWizard = factory(root.AuditQuestionBank, root.WorkbenchProfile, root.WorkbenchQuestionPack,
			root.WorkbenchPackEditor, root.WorkbenchAiStyle, root.WorkbenchTeamBundle, root.WorkbenchPackExample, root.WorkbenchKeyCheck);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Bank, Profile, QuestionPack, PackEditor, AiStyle, TeamBundle, Example, KeyCheck) {
	'use strict';

	if (!Bank || !Profile || !QuestionPack || !PackEditor || !AiStyle || !TeamBundle || !Example || !KeyCheck) {
		throw new Error('workbench-pack-wizard.js needs the question bank, profile, question pack, pack editor, AI style, team bundle, pack example and key check scripts loaded first');
	}

	const STEPS = Object.freeze(['start', 'workflow', 'profile', 'questions', 'style', 'report', 'sign']);
	const OUTPUT_MODES = Object.freeze(['local', 'download', 'sign']);
	const LAYER = 'organisation';

	function defaultWorkflow() {
		return {
			workspacePreset: 'balanced',
			tipsShow: true,
			reportVersionStyle: 'date',
			defaultReportTextStyle: 'prose',
			defaultAuditTarget: 'website',
			testerName: '',
			testerDepartment: '',
			secondTesterEnabled: false,
			secondTesterSameDepartment: true,
			followup: true,
			followupStructured: true,
		};
	}

	// Workbench light and dark theme surfaces (from style.css) used to
	// enforce AA contrast on accentColours before saving or signing.
	const DEFAULT_ACCENT_SURFACES = Object.freeze({
		light: Object.freeze({ backgrounds: ['#f3f3f3', '#ffffff'], onFill: '#ffffff' }),
		dark: Object.freeze({ backgrounds: ['#1e1e1e', '#2a2a2a'], onFill: '#171717' }),
	});

	// Dedicated storage keys for unsigned personal/local browser setup.
	// Kept strictly separate from TeamBundle.SEED_KEYS and PROVENANCE_KEY so
	// unsigned local choices can never leak into a signed organisation pack
	// or override AI organisation settings.
	const LOCAL_STORAGE_KEYS = Object.freeze({
		profile: 'a11yLocalSetupProfile',
		questionPack: 'a11yLocalSetupQuestionPack',
		aiStyle: 'a11yLocalSetupAiStyle',
		reportKit: 'a11yLocalSetupReportKit',
		meta: 'a11yLocalSetupMeta',
	});

	function allModulesEnabled() {
		return { workflow: true, profile: true, questions: true, style: true, report: true };
	}

	function moduleEnabled(state, key) {
		if (!state || !isObject(state.modules)) return true;
		return state.modules[key] !== false;
	}

	const REPORT_KIT_KEY = 'reportKit';

	// A writing style id is 2 to 61 characters, and "-style" is added to it.
	const ID_STEM_MAX = 55;
	const FALLBACK_STEM = 'organisation-pack';

	const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

	function idStem(name) {
		const stem = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
			.slice(0, ID_STEM_MAX).replace(/-+$/g, '');
		return stem.length >= 2 ? stem : FALLBACK_STEM;
	}

	// ---- the bank's questions ----

	let bankIndex = null;
	/* Every answerable bank question by id, with its own wording, its
	   section, its parent when it is a sub-question, and its place in the
	   section. */
	function bank() {
		if (bankIndex) return bankIndex;
		const tips = new Map();
		Object.values(Bank.checklistConfig).forEach(questions => (questions || []).forEach(question => {
			[question, question && question.subQuestion].forEach(entry => {
				if (entry && entry.id && typeof entry.tip === 'string') tips.set(entry.id, entry.tip);
			});
		}));
		const byId = new Map();
		const sections = PackEditor.questionOptions().map(section => {
			let parentId = '';
			const rows = section.questions.map(option => {
				if (!option.subQuestion) parentId = option.id;
				const row = { id: option.id, text: option.text, tip: tips.get(option.id) || '', sectionId: section.sectionId, parentId: option.subQuestion ? parentId : '' };
				byId.set(option.id, row);
				return row;
			});
			return { sectionId: section.sectionId, rows };
		});
		bankIndex = { byId, sections };
		return bankIndex;
	}

	// ---- state ----

	function emptyQuestions() {
		return { removed: [], reworded: {}, added: [], description: '' };
	}

	// The composer refuses angle brackets anywhere in a pack's wording, so
	// they are refused here, before a setup holds them.
	const hasMarkup = fields => ['text', 'tip'].some(key => typeof (fields && fields[key]) === 'string' && /[<>]/.test(fields[key]));

	/* A question pack's operations as a setup holds them: bank questions
	   left out, bank questions reworded, and checks of the pack's own. An
	   added check keeps its text while it is left out, so ticking it again
	   brings it back as it was. */
	function questionsFromDocument(document) {
		const questions = emptyQuestions();
		if (!document) return questions;
		if (typeof document.description === 'string') questions.description = document.description;
		(document.operations || []).forEach(operation => {
			if (operation.op === 'remove') questions.removed.push(operation.questionId);
			else if (operation.op === 'reword') {
				// A question reworded more than once keeps every field, the
				// last word on each, as applying them in turn does. New text
				// drops a short name given to the text before it.
				const fields = Object.assign({}, questions.reworded[operation.questionId]);
				if (operation.text !== undefined) delete fields.shortName;
				Object.assign(fields, clone(operation));
				delete fields.op;
				delete fields.questionId;
				questions.reworded[operation.questionId] = fields;
			} else if (operation.op === 'add') {
				questions.added.push({ section: operation.section, after: operation.after || '', question: clone(operation.question), kept: true });
			}
		});
		return questions;
	}

	/* The writing style as a setup holds it. A style's example texts and
	   description are carried into the next revision as they were. */
	function styleFromDocument(document) {
		const style = { directives: {}, guidance: {}, exemplars: [], description: '' };
		if (!document) return style;
		style.directives = clone(document.directives || {});
		style.guidance = clone(document.guidance || {});
		if (Array.isArray(document.exemplars)) style.exemplars = clone(document.exemplars);
		if (typeof document.description === 'string') style.description = document.description;
		return style;
	}

	function reportKitFromValues(values, ownKit) {
		if (ownKit) return { id: ownKit.id, own: clone(ownKit) };
		const id = values && typeof values[REPORT_KIT_KEY] === 'string' ? values[REPORT_KIT_KEY] : Bank.DEFAULT_REPORT_KIT_ID;
		return { id, own: null };
	}

	function profileValuesWithoutKit(document) {
		const values = clone((document && document.values) || {});
		delete values[REPORT_KIT_KEY];
		return values;
	}

	/* A clean-slate wizard with neutral WCAG 2.2 AA defaults and no example
	   organisation values. */
	function fromBlank() {
		return {
			source: 'blank',
			name: '',
			publisher: '',
			revision: 1,
			ids: null,
			modules: allModulesEnabled(),
			outputMode: 'local',
			workflow: defaultWorkflow(),
			profile: {},
			questions: emptyQuestions(),
			style: styleFromDocument(null),
			reportKit: { id: Bank.DEFAULT_REPORT_KIT_ID, own: null },
			wordTemplate: null,
			carried: emptyCarried(),
			aiLeftOut: false,
			licence: '',
			templateName: '',
		};
	}

	function withWorkflow(state, patch) {
		const next = clone(state);
		next.workflow = Object.assign(defaultWorkflow(), next.workflow || {});
		if (isObject(patch)) {
			if (['barebones', 'balanced', 'full'].includes(patch.workspacePreset)) next.workflow.workspacePreset = patch.workspacePreset;
			if (typeof patch.tipsShow === 'boolean') next.workflow.tipsShow = patch.tipsShow;
			if (['none', 'date', 'number', 'draft'].includes(patch.reportVersionStyle)) next.workflow.reportVersionStyle = patch.reportVersionStyle;
			if (['prose', 'structured'].includes(patch.defaultReportTextStyle)) next.workflow.defaultReportTextStyle = patch.defaultReportTextStyle;
			if (['website', 'application'].includes(patch.defaultAuditTarget)) next.workflow.defaultAuditTarget = patch.defaultAuditTarget;
			if (typeof patch.testerName === 'string') next.workflow.testerName = patch.testerName.trim().slice(0, 120);
			if (typeof patch.testerDepartment === 'string') next.workflow.testerDepartment = patch.testerDepartment.trim().slice(0, 120);
			if (typeof patch.secondTesterEnabled === 'boolean') next.workflow.secondTesterEnabled = patch.secondTesterEnabled;
			if (typeof patch.secondTesterSameDepartment === 'boolean') next.workflow.secondTesterSameDepartment = patch.secondTesterSameDepartment;
			if (typeof patch.followup === 'boolean') next.workflow.followup = patch.followup;
			if (typeof patch.followupStructured === 'boolean') next.workflow.followupStructured = patch.followupStructured;
		}
		return next;
	}

	function readWorkflowFromStorage(storage) {
		const wf = defaultWorkflow();
		if (!storage) return wf;
		try {
			const preset = storage.getItem('a11yLinearWorkspacePreset');
			if (['barebones', 'balanced', 'full'].includes(preset)) wf.workspacePreset = preset;
			const version = storage.getItem('a11yReportVersionStyle');
			if (['none', 'date', 'number', 'draft'].includes(version)) wf.reportVersionStyle = version;
			const tips = readJson(storage, 'a11yTips');
			if (isObject(tips) && typeof tips.show === 'boolean') wf.tipsShow = tips.show;
			const comps = readJson(storage, 'a11yLinearWorkspaceSettings');
			if (isObject(comps) && typeof comps.followup === 'boolean') wf.followup = comps.followup;
			if (isObject(comps) && typeof comps.followupStructured === 'boolean') wf.followupStructured = comps.followupStructured;
			const defaults = readJson(storage, 'a11yUserDefaults');
			if (isObject(defaults)) {
				if (['prose', 'structured'].includes(defaults.defaultReportTextStyle)) wf.defaultReportTextStyle = defaults.defaultReportTextStyle;
				if (['website', 'application'].includes(defaults.defaultAuditTarget)) wf.defaultAuditTarget = defaults.defaultAuditTarget;
				if (typeof defaults.testerName === 'string') wf.testerName = defaults.testerName;
				if (typeof defaults.testerDepartment === 'string') wf.testerDepartment = defaults.testerDepartment;
				if (typeof defaults.secondTesterEnabled === 'boolean') wf.secondTesterEnabled = defaults.secondTesterEnabled;
				if (typeof defaults.secondTesterSameDepartment === 'boolean') wf.secondTesterSameDepartment = defaults.secondTesterSameDepartment;
			}
		} catch (_) { /* ignore */ }
		return wf;
	}

	/* Read back a personal/local unsigned setup stored under LOCAL_STORAGE_KEYS,
	   or null when none is saved. */
	function fromLocalSetup(storage) {
		const meta = readJson(storage, LOCAL_STORAGE_KEYS.meta);
		const profileDoc = readJson(storage, LOCAL_STORAGE_KEYS.profile);
		const packDoc = readJson(storage, LOCAL_STORAGE_KEYS.questionPack);
		const styleDoc = readJson(storage, LOCAL_STORAGE_KEYS.aiStyle);
		const kitDoc = readJson(storage, LOCAL_STORAGE_KEYS.reportKit);
		if (!meta && !profileDoc && !packDoc && !styleDoc && !kitDoc) return null;
		const state = fromBlank();
		state.source = 'local';
		state.name = (meta && typeof meta.name === 'string') ? meta.name : '';
		state.outputMode = 'local';
		state.workflow = readWorkflowFromStorage(storage);
		const allowedReportKitIds = isObject(kitDoc) && typeof kitDoc.id === 'string' ? [kitDoc.id] : [];
		if (profileDoc && Profile.validateProfileDocument(profileDoc, { allowedReportKitIds }).ok) {
			state.profile = profileValuesWithoutKit(profileDoc);
		}
		if (packDoc && QuestionPack.validatePackDocument(packDoc).ok) {
			state.questions = questionsFromDocument(packDoc);
		}
		if (styleDoc && AiStyle.validateStyleDocument(styleDoc).ok) {
			state.style = styleFromDocument(styleDoc);
		}
		if (isObject(kitDoc) && typeof kitDoc.id === 'string') {
			state.reportKit = { id: kitDoc.id, own: clone(kitDoc) };
		} else if (isObject(profileDoc) && isObject(profileDoc.values)) {
			state.reportKit = reportKitFromValues(profileDoc.values, null);
		}
		return state;
	}

	function applyImportedOperations(next, operations, warnings) {
		const validSections = PackEditor.sectionOptions();
		const fallbackSection = validSections.includes('p5-compliance') ? 'p5-compliance' : (validSections[validSections.length - 1] || 'p5-compliance');
		operations.forEach((op, index) => {
			if (!isObject(op) || op.op !== 'add' || !isObject(op.question)) {
				warnings.push(`Skipped checklist item ${index + 1} (unsupported operation)`);
				return;
			}
			const text = String(op.question.text || '').trim();
			if (!text || hasMarkup({ text, tip: op.question.tip || '' })) {
				warnings.push(`Skipped checklist item ${index + 1} (empty or contains markup)`);
				return;
			}
			const section = validSections.includes(op.section) ? op.section : fallbackSection;
			const rawId = typeof op.question.id === 'string' ? op.question.id.trim().toLowerCase() : '';
			const heldAt = next.questions.added.findIndex(entry => entry.section === section && entry.question.text === text);
			const held = heldAt < 0 ? null : next.questions.added[heldAt];
			const id = held ? held.question.id : /^qx-[a-z0-9]+-[a-z0-9-]+$/.test(rawId) && !takenIds(next).has(rawId)
				? rawId
				: newQuestionId(next, text);
			const question = {
				id,
				text,
				failOn: op.question.failOn === 'yes' ? 'yes' : 'no',
			};
			const tip = String(op.question.tip || '').trim();
			if (tip) question.tip = tip;
			const candidate = { section, after: held ? held.after : '', question, kept: true };
			const place = held ? heldAt : next.questions.added.length;
			const probe = clone(next);
			probe.questions.added[place] = candidate;
			const probeDoc = questionPackDocument(Object.assign({}, probe, { modules: Object.assign(allModulesEnabled(), probe.modules, { questions: true }) }));
			const composed = probeDoc ? QuestionPack.composeQuestionPacks([probeDoc]) : { ok: true };
			if (!composed.ok) {
				warnings.push(`Skipped check "${text.slice(0, 40)}": ${composed.errors.map(PackEditor.plainError).join('; ')}`);
				return;
			}
			next.questions.added[place] = candidate;
		});
	}

	/* Merge a parsed import (from FettlePackImport) into a setup. */
	function fromImport(parsed, baseState, reportContent) {
		let next = clone(baseState || fromBlank());
		const warnings = [];
		if (!isObject(parsed) || !parsed.ok) return { ok: false, code: 'invalid-import' };
		if (parsed.kind === 'profile' && isObject(parsed.document)) {
			const checked = Profile.validateProfileDocument(parsed.document, { allowedReportKitIds: allowedReportKitIds(next) });
			if (!checked.ok) return { ok: false, code: 'invalid-profile', errors: checked.errors };
			next.profile = Object.assign({}, next.profile, profileValuesWithoutKit(parsed.document));
			next.modules = Object.assign(allModulesEnabled(), next.modules, { profile: true });
		} else if (parsed.kind === 'questionPack' && isObject(parsed.document)) {
			const checked = QuestionPack.validatePackDocument(parsed.document);
			if (!checked.ok) return { ok: false, code: 'invalid-question-pack', errors: checked.errors };
			next.questions = questionsFromDocument(parsed.document);
			next.modules = Object.assign(allModulesEnabled(), next.modules, { questions: true });
		} else if (parsed.kind === 'aiStyle' && isObject(parsed.document)) {
			const checked = AiStyle.validateStyleDocument(parsed.document);
			if (!checked.ok) return { ok: false, code: 'invalid-style', errors: checked.errors };
			next.style = styleFromDocument(parsed.document);
			next.modules = Object.assign(allModulesEnabled(), next.modules, { style: true });
		} else if (parsed.kind === 'reportKit' && isObject(parsed.document)) {
			const applied = withOwnReportKit(next, parsed.document, reportContent);
			if (!applied.ok) return applied;
			applied.state.modules = Object.assign(allModulesEnabled(), applied.state.modules, { report: true });
			return { ok: true, state: applied.state, warnings };
		} else if ((parsed.kind === 'teamBundle' || parsed.kind === 'signedBundle') && isObject(parsed.document)) {
			const bundle = parsed.kind === 'signedBundle' && isObject(parsed.document.bundle) ? parsed.document.bundle : parsed.document;
			if (typeof bundle.name === 'string' && bundle.name.trim()) next.name = bundle.name.trim();
			if (typeof bundle.publisher === 'string' && bundle.publisher.trim()) next.publisher = bundle.publisher.trim().toLowerCase();
			if (Array.isArray(bundle.reportKits) && bundle.reportKits[0] && reportContent) {
				const applied = withOwnReportKit(next, bundle.reportKits[0], reportContent);
				if (applied.ok) next.reportKit = applied.state.reportKit;
				else warnings.push('Report format in bundle could not be validated');
			}
			if (Array.isArray(bundle.profileLayers) && bundle.profileLayers[0]) {
				const check = Profile.validateProfileDocument(bundle.profileLayers[0], { allowedReportKitIds: allowedReportKitIds(next) });
				if (check.ok) next.profile = Object.assign({}, next.profile, profileValuesWithoutKit(bundle.profileLayers[0]));
				else warnings.push('Profile layer in bundle did not pass validation');
			}
			if (Array.isArray(bundle.questionPacks) && bundle.questionPacks[0]) {
				const check = QuestionPack.validatePackDocument(bundle.questionPacks[0]);
				if (check.ok) next.questions = questionsFromDocument(bundle.questionPacks[0]);
				else warnings.push('Question pack in bundle did not pass validation');
			}
			if (Array.isArray(bundle.aiStyles) && bundle.aiStyles[0]) {
				const check = AiStyle.validateStyleDocument(bundle.aiStyles[0]);
				if (check.ok) next.style = styleFromDocument(bundle.aiStyles[0]);
				else warnings.push('AI writing style in bundle did not pass validation');
			}
		} else if (parsed.kind === 'statement') {
			const cand = parsed.profileCandidates || {};
			if (cand.organisationName) {
				next.profile.statementOrganisationName = cand.organisationName;
				if (!next.name) next.name = cand.organisationName;
			}
			if (parsed.localOnly && parsed.localOnly.contactEmail) next.profile.statementEmail = parsed.localOnly.contactEmail;
			if (cand.accessibilityStatementReviewMonths) next.profile.accessibilityStatementReviewMonths = cand.accessibilityStatementReviewMonths;
			if (cand.statementResponseDays) next.profile.statementResponseDays = String(cand.statementResponseDays).trim();
			if (Array.isArray(parsed.standardLinks) && parsed.standardLinks.length && has(Bank.PROFILE_VALUE_DEFINITIONS, 'statementStandardLinks')) {
				next.profile.statementStandardLinks = parsed.standardLinks.map(l => ({ label: l.label, url: l.url }));
			}
			if (Array.isArray(parsed.customSections) && parsed.customSections.length && has(Bank.PROFILE_VALUE_DEFINITIONS, 'statementCustomSections')) {
				next.profile.statementCustomSections = parsed.customSections.map(s => ({ heading: s.heading, body: s.body }));
			}
			if (has(Bank.PROFILE_VALUE_DEFINITIONS, 'statementTemplate')) {
				next.profile.statementTemplate = Object.assign({}, next.profile.statementTemplate || {}, {
					preset: parsed.preset || 'voluntary',
					subjectTerm: parsed.subjectTerm || 'website',
				});
			}
			next.modules = Object.assign(allModulesEnabled(), next.modules, { profile: true });
		} else if (parsed.kind === 'checklist' && Array.isArray(parsed.operations)) {
			applyImportedOperations(next, parsed.operations, warnings);
			next.modules = Object.assign(allModulesEnabled(), next.modules, { questions: true });
		} else if (parsed.kind === 'styleGuide' && isObject(parsed.guidance)) {
			Object.entries(parsed.guidance).forEach(([group, lines]) => {
				if (has(AiStyle.DIRECTIVES, group) && Array.isArray(lines) && lines.length) {
					next.style.guidance[group] = lines.slice(0, AiStyle.GUIDANCE_MAX_LINES);
				} else {
					warnings.push(`Skipped unsupported writing-style group "${group}"`);
				}
			});
			next.modules = Object.assign(allModulesEnabled(), next.modules, { style: true });
		} else if (parsed.kind === 'aiExtract') {
			if (isObject(parsed.profile)) {
				const p = parsed.profile;
				const orgName = p.statementOrganisationName || p.organisationName;
				if (orgName) {
					next.profile.statementOrganisationName = String(orgName).trim();
					if (!next.name) next.name = String(orgName).trim();
				}
				if (Number.isInteger(p.accessibilityStatementReviewMonths) && p.accessibilityStatementReviewMonths >= 1) {
					next.profile.accessibilityStatementReviewMonths = p.accessibilityStatementReviewMonths;
				}
				if (p.statementResponseDays !== undefined && p.statementResponseDays !== null && String(p.statementResponseDays).trim()) {
					next.profile.statementResponseDays = String(p.statementResponseDays).trim();
				}
				if (isObject(p.statementTemplate)) {
					const st = withStructuredProfileValue(next, 'statementTemplate', p.statementTemplate);
					if (st.ok) next = st.state;
					else warnings.push('Skipped invalid statementTemplate from AI extract');
				}
				if (Array.isArray(p.statementStandardLinks) && p.statementStandardLinks.length) {
					const sl = withStructuredProfileValue(next, 'statementStandardLinks', p.statementStandardLinks);
					if (sl.ok) next = sl.state;
					else warnings.push('Skipped invalid statementStandardLinks from AI extract');
				}
				if (Array.isArray(p.statementCustomSections) && p.statementCustomSections.length) {
					const sc = withStructuredProfileValue(next, 'statementCustomSections', p.statementCustomSections);
					if (sc.ok) next = sc.state;
					else warnings.push('Skipped invalid statementCustomSections from AI extract');
				}
				next.modules = Object.assign(allModulesEnabled(), next.modules, { profile: true });
			}
			if (isObject(parsed.style)) {
				if (isObject(parsed.style.directives)) {
					Object.entries(parsed.style.directives).forEach(([group, entries]) => {
						if (!isObject(entries)) return;
						Object.entries(entries).forEach(([key, value]) => {
							const applied = withDirective(next, group, key, value);
							if (applied.ok) next = applied.state;
							else warnings.push(`Skipped unsupported style directive ${group}.${key}`);
						});
					});
				}
				if (isObject(parsed.style.guidance)) {
					Object.entries(parsed.style.guidance).forEach(([group, lines]) => {
						if (has(AiStyle.DIRECTIVES, group) && Array.isArray(lines) && lines.length) {
							next.style.guidance[group] = lines
								.map(l => String(l || '').trim().slice(0, AiStyle.GUIDANCE_MAX_CHARS))
								.filter(Boolean)
								.slice(0, AiStyle.GUIDANCE_MAX_LINES);
						} else {
							warnings.push(`Skipped unsupported style guidance group "${group}"`);
						}
					});
				}
				next.modules = Object.assign(allModulesEnabled(), next.modules, { style: true });
			}
			if (Array.isArray(parsed.operations) && parsed.operations.length) {
				applyImportedOperations(next, parsed.operations, warnings);
				next.modules = Object.assign(allModulesEnabled(), next.modules, { questions: true });
			}
		}
		return { ok: true, state: next, warnings };
	}

	function emptyCarried() {
		return { questionPacks: [], profileLayers: [], aiStyles: [], reportKits: [], aiOrganisation: null };
	}

	function readJson(storage, key) {
		let raw = null;
		try { raw = storage ? storage.getItem(key) : null; } catch (error) { raw = null; }
		if (!raw) return null;
		try { return JSON.parse(raw); } catch (error) { return null; }
	}

	/* The organisation document of one kind, and the others it carries,
	   which a setup passes through unchanged. */
	function splitLayer(documents) {
		const list = Array.isArray(documents) ? documents.filter(isObject) : [];
		const index = list.findIndex(document => document.layer === LAYER);
		return {
			own: index >= 0 ? list[index] : null,
			others: list.filter((document, at) => at !== index),
		};
	}

	/* A setup started from the pack in force in this browser, as its next
	   revision; null when no pack is in force or its documents cannot be
	   read back. `storage` holds the keys a signed pack's load writes. The
	   pack's licence and AI settings are carried as they were. Its Word
	   template is not in those keys, so it is named in `templateName`
	   rather than carried. */
	function fromPackInUse(storage) {
		const stored = readJson(storage, TeamBundle.PROVENANCE_KEY);
		const record = stored ? TeamBundle.normaliseProvenance(stored) : null;
		if (!record) return null;
		const keys = TeamBundle.SEED_KEYS;
		const packs = splitLayer(readJson(storage, keys.questionPacks));
		const profiles = splitLayer(readJson(storage, keys.profileLayers));
		const styles = splitLayer(readJson(storage, keys.aiStyles));
		const kits = Array.isArray(readJson(storage, keys.reportKits)) ? readJson(storage, keys.reportKits).filter(isObject) : [];
		// A page that supplies its own AI settings keeps the pack's beside
		// the provenance record instead of where the Workbench reads them.
		const seeded = readJson(storage, keys.aiOrganisation);
		const organisation = Array.isArray(seeded) && isObject(seeded[0]) ? seeded[0] : (isObject(stored.aiOrganisation) ? stored.aiOrganisation : null);
		const allowedReportKitIds = kits.map(kit => kit.id).filter(id => typeof id === 'string' && id);
		if (packs.own && !QuestionPack.validatePackDocument(packs.own).ok) return null;
		if (profiles.own && !Profile.validateProfileDocument(profiles.own, { allowedReportKitIds }).ok) return null;
		if (styles.own && !AiStyle.validateStyleDocument(styles.own).ok) return null;
		const values = (profiles.own && profiles.own.values) || {};
		const ownKit = kits.find(kit => kit.id === values[REPORT_KIT_KEY]) || null;
		return {
			source: 'in-use',
			name: typeof stored.name === 'string' && stored.name.trim() ? stored.name : record.publisher,
			publisher: record.publisher,
			revision: record.revision + 1,
			ids: {
				profile: profiles.own ? profiles.own.id : '',
				questionPack: packs.own ? packs.own.id : '',
				style: styles.own ? styles.own.id : '',
			},
			modules: allModulesEnabled(),
			outputMode: 'sign',
			profile: profileValuesWithoutKit(profiles.own),
			questions: questionsFromDocument(packs.own),
			style: styleFromDocument(styles.own),
			reportKit: reportKitFromValues(values, ownKit),
			wordTemplate: null,
			carried: {
				questionPacks: clone(packs.others),
				profileLayers: clone(profiles.others),
				aiStyles: clone(styles.others),
				reportKits: clone(kits.filter(kit => kit !== ownKit)),
				aiOrganisation: clone(organisation),
			},
			aiLeftOut: false,
			licence: TeamBundle.LICENCES.includes(stored.licence) ? stored.licence : '',
			templateName: typeof stored.templateName === 'string' ? stored.templateName : '',
		};
	}

	/* The revision line for the pack in use, for the start step's choice:
	   { name, publisher, revision, next } or null. */
	function packInUse(storage) {
		const state = fromPackInUse(storage);
		return state ? { name: state.name, publisher: state.publisher, revision: state.revision - 1, next: state.revision } : null;
	}

	/* The state to go on from once `signedRevision` is signed. A pack is
	   signed once per revision, so a later change makes the next revision
	   rather than a second file under the same number. */
	function nextRevisionAfter(state, signedRevision) {
		if (!Number.isInteger(signedRevision) || state.revision > signedRevision) return state;
		return Object.assign(clone(state), { revision: signedRevision + 1 });
	}

	// ---- the start step ----

	function withPack(state, fields) {
		const next = clone(state);
		if (fields && has(fields, 'name')) next.name = String(fields.name == null ? '' : fields.name);
		if (fields && has(fields, 'publisher')) next.publisher = String(fields.publisher == null ? '' : fields.publisher).trim().toLowerCase();
		return next;
	}

	function withOutputMode(state, mode) {
		if (!OUTPUT_MODES.includes(mode)) return { ok: false, code: 'unknown-output-mode' };
		const next = clone(state);
		next.outputMode = mode;
		return { ok: true, state: next };
	}

	function checkStart(state) {
		const problems = [];
		const mode = state.outputMode || 'sign';
		const name = String(state.name || '').trim();
		if (mode === 'sign') {
			if (!name) problems.push({ field: 'name', code: 'missing' });
			else if (name.length > TeamBundle.NAME_MAX) problems.push({ field: 'name', code: 'too-long', max: TeamBundle.NAME_MAX });
			if (!state.publisher) problems.push({ field: 'publisher', code: 'missing' });
			else if (state.publisher === Example.publisher) problems.push({ field: 'publisher', code: 'example' });
			else if (!TeamBundle.isDomain(state.publisher)) problems.push({ field: 'publisher', code: 'not-domain' });
		} else if (name.length > TeamBundle.NAME_MAX) {
			problems.push({ field: 'name', code: 'too-long', max: TeamBundle.NAME_MAX });
		}
		return problems;
	}

	// ---- the questions step ----

	function namespace(state) {
		const label = String(state.publisher || '').split('.')[0].replace(/[^a-z0-9]+/g, '');
		return label || idStem(state.name).split('-')[0];
	}

	/* The six sections as the questions step lists them: each bank
	   question with whether it stays and whether it is reworded, and the
	   pack's own checks in their places. */
	function questionModel(state) {
		const questions = state.questions;
		const removed = new Set(questions.removed);
		const addedBySection = new Map();
		questions.added.forEach(entry => {
			if (!addedBySection.has(entry.section)) addedBySection.set(entry.section, []);
			addedBySection.get(entry.section).push(entry);
		});
		return bank().sections.map(section => {
			const rows = [];
			const placed = new Set();
			const addedRow = entry => ({
				id: entry.question.id,
				text: entry.question.text,
				tip: entry.question.tip || '',
				kept: entry.kept,
				added: true,
				reworded: false,
				subQuestion: false,
				parentLeftOut: false,
			});
			const placeAfter = id => {
				(addedBySection.get(section.sectionId) || []).forEach(entry => {
					if (entry.after === id && !placed.has(entry)) {
						placed.add(entry);
						rows.push(addedRow(entry));
						placeAfter(entry.question.id);
					}
				});
			};
			section.rows.forEach(row => {
				const reword = questions.reworded[row.id];
				const parentLeftOut = !!row.parentId && removed.has(row.parentId);
				rows.push({
					id: row.id,
					text: reword && reword.text ? reword.text : row.text,
					tip: reword && reword.tip ? reword.tip : '',
					kept: !removed.has(row.id) && !parentLeftOut,
					added: false,
					reworded: !!reword,
					subQuestion: !!row.parentId,
					parentLeftOut,
				});
				placeAfter(row.id);
			});
			(addedBySection.get(section.sectionId) || []).forEach(entry => {
				if (!placed.has(entry)) {
					placed.add(entry);
					rows.push(addedRow(entry));
				}
			});
			return {
				sectionId: section.sectionId,
				total: rows.length,
				kept: rows.filter(row => row.kept).length,
				reworded: rows.filter(row => row.reworded && row.kept).length,
				added: rows.filter(row => row.added && row.kept).length,
				rows,
			};
		});
	}

	function takenIds(state) {
		const ids = new Set(bank().byId.keys());
		state.questions.added.forEach(entry => ids.add(entry.question.id));
		return ids;
	}

	function newQuestionId(state, text) {
		const suggested = PackEditor.suggestQuestionId({ text, packId: namespace(state) }) || `qx-${namespace(state)}-check`;
		const taken = takenIds(state);
		if (!taken.has(suggested)) return suggested;
		let count = 2;
		while (taken.has(`${suggested}-${count}`)) count += 1;
		return `${suggested}-${count}`;
	}

	/* The changes the pack makes to the bank, for the questions step's
	   summary: texts as staff will read them. */
	function questionChanges(state) {
		const rows = questionModel(state).flatMap(section => section.rows);
		const removed = new Set(state.questions.removed);
		return {
			leftOut: rows.filter(row => !row.added && removed.has(row.id)).map(row => ({ id: row.id, text: bank().byId.get(row.id).text })),
			reworded: rows.filter(row => row.reworded && row.kept).map(row => ({ id: row.id, text: row.text })),
			added: rows.filter(row => row.added && row.kept).map(row => ({ id: row.id, text: row.text })),
		};
	}

	function questionOperations(state) {
		const questions = state.questions;
		const removed = new Set(questions.removed);
		const leftOut = id => {
			const row = bank().byId.get(id);
			return removed.has(id) || (!!row && !!row.parentId && removed.has(row.parentId));
		};
		const operations = [];
		// A sub-question goes with its parent, so only the parent's removal
		// is written.
		questions.removed.forEach(id => {
			const row = bank().byId.get(id);
			if (row && !(row.parentId && removed.has(row.parentId))) operations.push({ op: 'remove', questionId: id });
		});
		Object.keys(questions.reworded).forEach(id => {
			if (!leftOut(id)) operations.push(Object.assign({ op: 'reword', questionId: id }, clone(questions.reworded[id])));
		});
		const keptAdded = new Set(questions.added.filter(entry => entry.kept).map(entry => entry.question.id));
		questions.added.forEach(entry => {
			if (!entry.kept) return;
			const operation = { op: 'add', section: entry.section, question: clone(entry.question) };
			// A check can follow only a question the pack keeps, so one whose
			// anchor is left out goes to the end of its section.
			if (entry.after && ((bank().byId.has(entry.after) && !leftOut(entry.after)) || keptAdded.has(entry.after))) {
				operation.after = entry.after;
			}
			operations.push(operation);
		});
		return operations;
	}

	// ---- the writing style step ----

	function withDirective(state, group, key, value) {
		const definitions = AiStyle.DIRECTIVES[group];
		if (!definitions || !has(definitions, key)) return { ok: false, code: 'unknown-directive' };
		const next = clone(state);
		const neutralValue = AiStyle.NEUTRAL_STYLE && AiStyle.NEUTRAL_STYLE.directives[group]
			? AiStyle.NEUTRAL_STYLE.directives[group][key]
			: undefined;
		if (value === neutralValue) {
			if (next.style.directives[group]) {
				delete next.style.directives[group][key];
				if (!Object.keys(next.style.directives[group]).length) delete next.style.directives[group];
			}
		} else {
			next.style.directives[group] = Object.assign({}, next.style.directives[group], { [key]: value });
		}
		return { ok: true, state: next };
	}

	function checkStyle(state) {
		const problems = [];
		Object.keys(state.style.guidance).forEach(group => {
			const lines = state.style.guidance[group];
			if (lines.length > AiStyle.GUIDANCE_MAX_LINES) problems.push({ field: `guidance.${group}`, code: 'too-many-lines', max: AiStyle.GUIDANCE_MAX_LINES });
			const long = lines.findIndex(line => line.length > AiStyle.GUIDANCE_MAX_CHARS);
			if (long >= 0) problems.push({ field: `guidance.${group}`, code: 'line-too-long', line: long + 1, max: AiStyle.GUIDANCE_MAX_CHARS });
		});
		const document = styleDocument(state);
		if (!problems.length && document) {
			const checked = AiStyle.validateStyleDocument(document);
			if (!checked.ok) problems.push({ field: 'style', code: 'invalid', errors: checked.errors });
		}
		return problems;
	}

	/* What the AI is told: the directives in force for every group, the
	   house rules, and how many settings differ from Auditpad's own. */
	function styleModel(state) {
		const document = styleDocument(state);
		const composed = document ? AiStyle.composeStyles([document]) : { ok: false };
		const style = composed.ok ? composed.style : AiStyle.NEUTRAL_STYLE;
		const neutral = AiStyle.NEUTRAL_STYLE.directives;
		let changed = 0;
		Object.keys(style.directives).forEach(group => {
			Object.keys(style.directives[group]).forEach(key => {
				if (style.directives[group][key] !== neutral[group][key]) changed += 1;
			});
		});
		const guidanceLines = Object.values(style.guidance).reduce((total, lines) => total + lines.length, 0);
		return { directives: clone(style.directives), guidance: clone(style.guidance), changed, guidanceLines };
	}

	// ---- the report format step ----

	/* The formats the pack can name: Auditpad's own and the ones the pack
	   carries. A format that is on this page only because of the pack in
	   use is not offered, since the signed pack would not carry it. */
	function reportKits(state) {
		const kits = Bank.SHIPPED_REPORT_KITS.map(kit => ({ id: kit.id, label: kit.label, own: false }));
		const carried = (state.carried && state.carried.reportKits) || [];
		[state.reportKit.own].concat(carried).forEach(document => {
			if (!isObject(document) || typeof document.id !== 'string' || kits.some(kit => kit.id === document.id)) return;
			kits.push({ id: document.id, label: document.label || document.id, own: true });
		});
		return kits;
	}

	/* Add the organisation's own report kit document and choose it.
	   `reportContent` is the page's FettleReportContent. Returns { ok,
	   state } or { ok: false, code, errors }. */
	function withOwnReportKit(state, document, reportContent) {
		if (!reportContent || typeof reportContent.validateReportKitDocument !== 'function') return { ok: false, code: 'cannot-check' };
		let kit;
		try {
			kit = reportContent.validateReportKitDocument(document, 'report kit');
		} catch (error) {
			return { ok: false, code: 'invalid', errors: [error && error.message ? error.message : String(error)] };
		}
		if (Bank.SHIPPED_REPORT_KITS.some(shipped => shipped.id === kit.id)) return { ok: false, code: 'shipped-id' };
		const next = clone(state);
		next.reportKit = { id: kit.id, own: clone(document) };
		// A file with the id of a format the pack already carries replaces it.
		if (next.carried) next.carried.reportKits = next.carried.reportKits.filter(carried => !isObject(carried) || carried.id !== kit.id);
		return { ok: true, state: next };
	}

	// ---- documents and the bundle ----

	function ids(state) {
		const stem = idStem(state.name);
		const kept = state.ids || {};
		return {
			profile: kept.profile || stem,
			questionPack: kept.questionPack || stem,
			style: kept.style || `${stem}-style`,
		};
	}

	function allowedReportKitIds(state) {
		const idsList = [];
		const push = doc => {
			if (isObject(doc) && typeof doc.id === 'string' && doc.id && !idsList.includes(doc.id)) {
				idsList.push(doc.id);
			}
		};
		if (moduleEnabled(state, 'report')) {
			if (state && state.reportKit) push(state.reportKit.own);
			if (state && state.carried && Array.isArray(state.carried.reportKits)) {
				state.carried.reportKits.forEach(push);
			}
		}
		return idsList;
	}

	function checkAccentColoursContrast(accentColours, surfaces) {
		if (!accentColours || typeof Profile.validateAccentColours !== 'function') return { ok: true };
		return Profile.validateAccentColours(accentColours, surfaces || DEFAULT_ACCENT_SURFACES);
	}

	/* Set or clear one structured profile value (statementTemplate,
	   sectionWording, statementStandardLinks, statementCustomSections,
	   accentColours). Validated against Profile.validateProfileDocument
	   and (for accentColours) light/dark AA contrast. */
	function withStructuredProfileValue(state, key, value, options) {
		if (key === REPORT_KIT_KEY || !has(Bank.PROFILE_VALUE_DEFINITIONS, key)) return { ok: false, code: 'unknown-value' };
		const next = clone(state);
		if (value === null || value === undefined || (Array.isArray(value) && !value.length) || (isObject(value) && !Object.keys(value).length)) {
			delete next.profile[key];
			return { ok: true, state: next };
		}
		next.profile[key] = clone(value);
		const probe = {
			schema: Profile.PROFILE_SCHEMA,
			schemaVersion: Profile.PROFILE_SCHEMA_VERSION,
			layer: LAYER,
			id: ids(next).profile,
			values: { [key]: next.profile[key] },
		};
		const checked = Profile.validateProfileDocument(probe, { allowedReportKitIds: allowedReportKitIds(next) });
		if (!checked.ok) return { ok: false, code: 'invalid', errors: checked.errors };
		if (key === 'accentColours') {
			const contrast = checkAccentColoursContrast(next.profile.accentColours, options && options.surfaces);
			if (!contrast.ok) return { ok: false, code: 'invalid-contrast', errors: contrast.errors };
		}
		return { ok: true, state: next };
	}

	function withWordTemplate(state, templateInfo) {
		const next = clone(state);
		if (!templateInfo) {
			next.wordTemplate = null;
			next.templateName = '';
			return { ok: true, state: next };
		}
		const name = isObject(templateInfo)
			? (typeof templateInfo.name === 'string' ? templateInfo.name : templateInfo.filename)
			: '';
		const data = isObject(templateInfo)
			? (typeof templateInfo.data === 'string' ? templateInfo.data : templateInfo.base64)
			: '';
		if (!name || !data || !/\.(docx|dotx)$/i.test(name)) {
			return { ok: false, code: 'invalid-template' };
		}
		const entry = { name, data };
		if (isObject(templateInfo.mapping)) entry.mapping = clone(templateInfo.mapping);
		next.wordTemplate = entry;
		next.templateName = name;
		return { ok: true, state: next };
	}

	/* Save the wording edited on the page as part of this browser's own
	   setup, on top of what it already holds. A check the setup added is
	   changed where it stands, and wording for a check that is no longer
	   there is left out. How the person works is not part of the edit, so
	   it stays as stored. Takes and returns what saveLocalSetup does. */
	function saveLiveEdits(drafts, storage, options) {
		const next = fromLocalSetup(storage) || fromBlank();
		next.modules.workflow = false;
		Object.entries(drafts.reworded || {}).forEach(([id, fields]) => {
			const added = next.questions.added.find(entry => entry.question.id === id);
			if (added) Object.assign(added.question, clone(fields));
			else if (bank().byId.has(id)) next.questions.reworded[id] = Object.assign({}, next.questions.reworded[id], clone(fields));
		});
		const sections = drafts.sectionWording || {};
		if (Object.keys(sections).length) {
			const wording = next.profile.sectionWording = Object.assign({}, next.profile.sectionWording);
			Object.keys(sections).forEach(id => { wording[id] = Object.assign({}, wording[id], clone(sections[id])); });
		}
		return saveLocalSetup(next, storage, options);
	}

	/* Build validated local-browser setup layers (never touching signed-pack
	   storage keys or AI organisation settings). */
	function buildLocalSetup(state, options) {
		const opts = options || {};
		const own = documents(state);
		const problems = [];
		const kitIds = allowedReportKitIds(state);
		if (own.profile) {
			const p = Profile.validateProfileDocument(own.profile, { allowedReportKitIds: kitIds });
			if (!p.ok) problems.push({ field: 'profile', code: 'invalid', errors: p.errors });
			else if (own.profile.values && own.profile.values.accentColours) {
				const contrast = checkAccentColoursContrast(own.profile.values.accentColours, opts.surfaces);
				if (!contrast.ok) problems.push({ field: 'accentColours', code: 'invalid-contrast', errors: contrast.errors });
			}
		}
		if (own.questionPack) {
			const q = QuestionPack.composeQuestionPacks([own.questionPack]);
			if (!q.ok) problems.push({ field: 'questions', code: 'invalid', errors: q.errors.map(PackEditor.plainError) });
		}
		if (own.style) {
			const s = AiStyle.validateStyleDocument(own.style);
			if (!s.ok) problems.push({ field: 'style', code: 'invalid', errors: s.errors });
		}
		let reportKit = null;
		if (moduleEnabled(state, 'report') && state.reportKit && state.reportKit.own) {
			if (!opts.reportContent || typeof opts.reportContent.validateReportKitDocument !== 'function') {
				problems.push({ field: 'reportKit', code: 'cannot-check' });
			} else {
				try {
					opts.reportContent.validateReportKitDocument(state.reportKit.own, 'report kit');
					reportKit = clone(state.reportKit.own);
				} catch (error) {
					problems.push({ field: 'reportKit', code: 'invalid', errors: [error && error.message ? error.message : String(error)] });
				}
			}
		}
		if (problems.length) return { ok: false, problems };
		return {
			ok: true,
			layers: {
				profile: own.profile,
				questionPack: own.questionPack,
				aiStyle: own.style,
				reportKit,
				meta: {
					name: String(state.name || '').trim() || 'Local setup',
					unsigned: true,
					updatedAt: new Date().toISOString(),
				},
			},
		};
	}

	const WORKFLOW_STORAGE_KEYS = Object.freeze(['a11yLinearWorkspacePreset', 'a11yLinearWorkspaceSettings', 'a11yReportVersionStyle', 'a11yTips', 'a11yUserDefaults']);

	/* Save a state as this browser's own setup. Every part is written or none
	   is: a write that fails puts back what was stored. Returns { ok: true },
	   { ok: false, problems } for a setup that does not check, or { ok: false,
	   code: 'storage' } where the browser would not store it. */
	function saveLocalSetup(state, storage, options) {
		const built = buildLocalSetup(state, options);
		if (!built.ok) return built;
		if (!storage) return { ok: false, code: 'storage' };
		const keys = Object.values(LOCAL_STORAGE_KEYS).concat(WORKFLOW_STORAGE_KEYS);
		let before;
		try {
			before = keys.map(key => [key, storage.getItem(key)]);
		} catch (_) {
			return { ok: false, code: 'storage' };
		}
		const write = (key, value) => {
			if (value) storage.setItem(key, JSON.stringify(value));
			else storage.removeItem(key);
		};
		const merge = (key, patch) => {
			const kept = readJson(storage, key);
			storage.setItem(key, JSON.stringify(Object.assign({}, isObject(kept) ? kept : {}, patch)));
		};
		try {
			if (moduleEnabled(state, 'workflow') && state.workflow) {
				const workflow = Object.assign(defaultWorkflow(), state.workflow);
				storage.setItem('a11yLinearWorkspacePreset', workflow.workspacePreset);
				storage.setItem('a11yReportVersionStyle', workflow.reportVersionStyle);
				merge('a11yTips', { show: workflow.tipsShow !== false });
				merge('a11yLinearWorkspaceSettings', { followup: workflow.followup !== false, followupStructured: workflow.followupStructured !== false });
				storage.setItem('a11yUserDefaults', JSON.stringify({
					defaultReportTextStyle: workflow.defaultReportTextStyle,
					defaultAuditTarget: workflow.defaultAuditTarget,
					testerName: workflow.testerName || '',
					testerDepartment: workflow.testerDepartment || '',
					secondTesterEnabled: workflow.secondTesterEnabled === true,
					secondTesterSameDepartment: workflow.secondTesterSameDepartment !== false,
				}));
			}
			if (moduleEnabled(state, 'profile')) write(LOCAL_STORAGE_KEYS.profile, built.layers.profile);
			if (moduleEnabled(state, 'questions')) write(LOCAL_STORAGE_KEYS.questionPack, built.layers.questionPack);
			if (moduleEnabled(state, 'style')) write(LOCAL_STORAGE_KEYS.aiStyle, built.layers.aiStyle);
			if (moduleEnabled(state, 'report')) write(LOCAL_STORAGE_KEYS.reportKit, built.layers.reportKit);
			write(LOCAL_STORAGE_KEYS.meta, built.layers.meta);
		} catch (_) {
			// Every new value goes before an old one returns, so a full store
			// has room for all it held.
			before.forEach(([key]) => { try { storage.removeItem(key); } catch (_e) { /* the rest still go */ } });
			before.forEach(([key, value]) => {
				try { if (value !== null) storage.setItem(key, value); } catch (_e) { /* the rest are still put back */ }
			});
			return { ok: false, code: 'storage' };
		}
		return { ok: true };
	}

	// `guess` is set where only the person can say whether it is a key, for
	// WorkbenchKeyCheck.settle to ask.
	function keyProblem(value) {
		const key = KeyCheck.inValue(value);
		return key && { ok: false, guess: key.sure ? null : key, problems: [{ field: 'pack', code: 'key', errors: [key.sure && key.kind ? `it contains a credential ${KeyCheck.place(key)} (${key.kind})` : `it seems to hold a key or password ${KeyCheck.place(key)}`] }] };
	}

	/* Build standalone validated JSON files and (when a publisher domain is
	   present or placeholder omitted) an unsigned bundle for download without
	   Ed25519 signing. */
	function buildUnsignedDownload(state, options) {
		const local = buildLocalSetup(state, options);
		if (!local.ok) return local;
		const key = keyProblem(local.layers);
		if (key) return key;
		const stem = idStem(state.name);
		const files = [];
		const addFile = (filename, kind, label, document) => {
			if (!document) return;
			files.push({ filename, kind, label, document, text: `${JSON.stringify(document, null, '\t')}\n` });
		};
		addFile(`${stem}-profile.json`, 'profile', 'Profile JSON', local.layers.profile);
		addFile(`${stem}-question-pack.json`, 'questionPack', 'Question pack JSON', local.layers.questionPack);
		addFile(`${stem}-ai-style.json`, 'aiStyle', 'AI writing style JSON', local.layers.aiStyle);
		addFile(`${stem}-report-format.json`, 'reportKit', 'Report format JSON', local.layers.reportKit);
		return { ok: true, files, layers: local.layers };
	}

	function profileDocument(state) {
		if (!moduleEnabled(state, 'profile')) return null;
		const values = clone(state.profile);
		const includeDefaultKit = state.source === 'in-use';
		const customKitIds = allowedReportKitIds(state);
		const kitAllowed = Bank.REPORT_KIT_IDS.includes(state.reportKit.id) || customKitIds.includes(state.reportKit.id);
		if (moduleEnabled(state, 'report')
			&& kitAllowed
			&& (includeDefaultKit || state.reportKit.id !== Bank.DEFAULT_REPORT_KIT_ID)) {
			values[REPORT_KIT_KEY] = state.reportKit.id;
		}
		if (!Object.keys(values).length) return null;
		return { schema: Profile.PROFILE_SCHEMA, schemaVersion: Profile.PROFILE_SCHEMA_VERSION, layer: LAYER, id: ids(state).profile, values };
	}

	function questionPackDocument(state) {
		if (!moduleEnabled(state, 'questions')) return null;
		const operations = questionOperations(state);
		if (!operations.length) return null;
		const document = {
			schema: QuestionPack.PACK_SCHEMA,
			schemaVersion: QuestionPack.PACK_SCHEMA_VERSION,
			layer: LAYER,
			id: ids(state).questionPack,
			version: state.revision,
		};
		if (state.questions.description) document.description = state.questions.description;
		document.operations = operations;
		return document;
	}

	/* The organisation's writing style, or null when it sets nothing: the
	   style format refuses a document with no directive, house rule or
	   example text, and a pack without one leaves Auditpad's own style in
	   force. */
	function styleDocument(state) {
		if (!moduleEnabled(state, 'style')) return null;
		const style = state.style;
		const exemplars = Array.isArray(style.exemplars) ? style.exemplars : [];
		const setsDirective = Object.values(style.directives).some(group => isObject(group) && Object.keys(group).length);
		if (!setsDirective && !Object.keys(style.guidance).length && !exemplars.length) return null;
		const document = {
			schema: AiStyle.STYLE_SCHEMA,
			schemaVersion: AiStyle.STYLE_SCHEMA_VERSION,
			layer: LAYER,
			id: ids(state).style,
			version: state.revision,
		};
		if (style.description) document.description = style.description;
		document.directives = clone(style.directives);
		document.guidance = clone(style.guidance);
		if (exemplars.length) document.exemplars = clone(exemplars);
		return document;
	}

	/* The organisation documents the pack carries. A question pack that
	   changes nothing, a profile with no value and a style that sets
	   nothing are left out. */
	function documents(state) {
		return { profile: profileDocument(state), questionPack: questionPackDocument(state), style: styleDocument(state) };
	}

	function checkProfile(state, options) {
		const document = profileDocument(state);
		if (!document) return [];
		const checked = Profile.validateProfileDocument(document, { allowedReportKitIds: allowedReportKitIds(state) });
		if (!checked.ok) return [{ field: 'profile', code: 'invalid', errors: checked.errors }];
		if (document.values && document.values.accentColours) {
			const contrast = checkAccentColoursContrast(document.values.accentColours, options && options.surfaces);
			if (!contrast.ok) return [{ field: 'accentColours', code: 'invalid-contrast', errors: contrast.errors }];
		}
		return [];
	}

	function checkQuestions(state) {
		const document = questionPackDocument(state);
		if (!document) return [];
		const composed = QuestionPack.composeQuestionPacks([document]);
		return composed.ok ? [] : [{ field: 'questions', code: 'invalid', errors: composed.errors.map(PackEditor.plainError) }];
	}

	/* The problems that keep one step from going on, as { field, code, … }
	   records; an empty list means the step is complete. */
	function checkStep(state, step) {
		if (step === 'start') return checkStart(state);
		if (step === 'profile') return checkProfile(state);
		if (step === 'questions') return checkQuestions(state);
		if (step === 'style') return checkStyle(state);
		if (step === 'report') return reportKits(state).some(kit => kit.id === state.reportKit.id) ? [] : [{ field: 'reportKit', code: 'unknown-report-kit' }];
		return [];
	}

	function bundleObject(state, fettleVersion) {
		const own = documents(state);
		const carried = state.carried || emptyCarried();
		const bundle = {
			format: TeamBundle.BUNDLE_FORMAT,
			version: TeamBundle.BUNDLE_VERSION,
			name: String(state.name || '').trim(),
			publisher: state.publisher,
			revision: state.revision,
			minFettleVersion: fettleVersion,
		};
		const lists = {
			questionPacks: moduleEnabled(state, 'questions')
				? [own.questionPack].filter(Boolean).concat(clone(carried.questionPacks))
				: [],
			profileLayers: moduleEnabled(state, 'profile')
				? [own.profile].filter(Boolean).concat(clone(carried.profileLayers))
				: [],
			aiStyles: moduleEnabled(state, 'style')
				? [own.style].filter(Boolean).concat(clone(carried.aiStyles))
				: [],
			reportKits: moduleEnabled(state, 'report')
				? (state.reportKit.own ? [clone(state.reportKit.own)] : []).concat(clone(carried.reportKits))
				: [],
		};
		Object.keys(lists).forEach(field => { if (lists[field].length) bundle[field] = lists[field]; });
		if (moduleEnabled(state, 'report') && state.wordTemplate) {
			const name = state.wordTemplate.name || state.wordTemplate.filename;
			const data = state.wordTemplate.data || state.wordTemplate.base64;
			if (name && data) {
				bundle.wordTemplate = { name, data };
				if (isObject(state.wordTemplate.mapping)) bundle.wordTemplate.mapping = clone(state.wordTemplate.mapping);
			}
		}
		if (carried.aiOrganisation && !state.aiLeftOut) bundle.aiOrganisation = clone(carried.aiOrganisation);
		if (state.licence) bundle.licence = state.licence;
		return bundle;
	}

	/* Carry the AI settings of the pack the setup started from, or leave
	   them out of the pack. */
	function withAiSettings(state, carried) {
		const next = clone(state);
		next.aiLeftOut = !carried;
		return next;
	}

	/* The unsigned pack, checked by every validator a load runs. `options`
	   is { fettleVersion, reportContent }: the running Auditpad version, which
	   the pack names as the oldest that opens it, and the page's
	   FettleReportContent. Returns { ok, bundle, text, bytes } with the
	   exact text to sign, or { ok: false, step, problems } naming the first
	   step that needs a change. */
	function buildBundle(state, options) {
		const opts = options || {};
		for (const step of STEPS) {
			const problems = checkStep(state, step);
			if (problems.length) return { ok: false, step, problems };
		}
		const bundle = bundleObject(state, opts.fettleVersion);
		const checked = TeamBundle.validateBundle(bundle);
		if (!checked.ok) return { ok: false, step: 'sign', problems: [{ field: 'pack', code: 'invalid', errors: checked.errors }] };
		const layers = TeamBundle.validateLayers(bundle, {
			questionPack: QuestionPack,
			profile: Profile,
			aiStyle: AiStyle,
			reportContent: opts.reportContent,
		});
		if (!layers.ok) return { ok: false, step: 'sign', problems: [{ field: 'pack', code: 'invalid', errors: layers.errors }] };
		const key = keyProblem(bundle);
		if (key) return Object.assign({ step: 'sign' }, key);
		const text = `${JSON.stringify(bundle, null, '\t')}\n`;
		return { ok: true, bundle, text, bytes: new TextEncoder().encode(text) };
	}

	/* The counts the start step's aside and the sign step's summary show. */
	function summary(state) {
		const changes = questionChanges(state);
		const style = styleModel(state);
		const kit = reportKits(state).find(entry => entry.id === state.reportKit.id) || null;
		return {
			name: String(state.name || '').trim(),
			organisation: typeof state.profile.statementOrganisationName === 'string' ? state.profile.statementOrganisationName : '',
			publisher: state.publisher,
			revision: state.revision,
			profileValues: Object.keys(state.profile).length,
			leftOut: changes.leftOut.length,
			reworded: changes.reworded.length,
			added: changes.added.length,
			styleChanged: style.changed,
			guidanceLines: style.guidanceLines,
			reportKit: kit,
			// The host of the AI service the carried AI settings name, or ''.
			aiService: state.carried && state.carried.aiOrganisation ? TeamBundle.aiServiceHost(state.carried.aiOrganisation) || '' : '',
			aiLeftOut: !!state.aiLeftOut,
			templateName: state.templateName || '',
		};
	}

	return Object.freeze({
		STEPS,
		OUTPUT_MODES,
		LOCAL_STORAGE_KEYS,
		fromBlank,
		fromLocalSetup,
		fromImport,
		fromPackInUse,
		packInUse,
		nextRevisionAfter,
		withPack,
		withWorkflow,
		defaultWorkflow,
		readWorkflowFromStorage,
		withOutputMode,
		withStructuredProfileValue,
		questionModel,
		questionChanges,
		withDirective,
		styleModel,
		reportKits,
		withOwnReportKit,
		withWordTemplate,
		withAiSettings,
		saveLiveEdits,
		documents,
		checkStep,
		buildLocalSetup,
		saveLocalSetup,
		buildUnsignedDownload,
		buildBundle,
		summary,
	});
}));
