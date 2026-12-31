/* ============================================
   AUDITPAD — STATEMENT DATA DERIVATION
   ============================================
   Pure derivation of the accessibility statement's evidence from an audit
   document: which WCAG success criteria are failing (from automated
   findings and from failing checklist answers via the shared
   criterion ↔ question mapping), which failing checks carry no criterion
   mapping (practice checks that never enter the statement), and which
   catalogue criteria have no manual checklist question at all — the
   honesty note a statement must carry about assessment coverage.
   UMD with the question bank and utils as dependencies; loadable in the
   Workbench page and directly in Node smokes. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./question-bank.js'), require('./workbench-utils.js'), () => require('./workbench-copy.js').coverage);
	} else {
		root.FettleStatementData = factory(root.AuditQuestionBank, root.WorkbenchUtils, () => root.WorkbenchCopy?.coverage);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (AuditQuestionBank, WorkbenchUtils, coverageCopy) {
	'use strict';

	if (!AuditQuestionBank || !WorkbenchUtils) {
		throw new Error('statement-data.js needs question-bank.js and workbench-utils.js loaded first');
	}

	// The criteria an audit is measured against: Levels A and AA. A Level AAA
	// criterion can carry a finding, but it never counts towards conformance.
	const AUDITED_CRITERIA = WorkbenchUtils.wcagCriteria.filter(entry => entry.level !== 'AAA');
	const isLevelAaa = WorkbenchUtils.isLevelAaa;
	// No prototype, so a stored value such as "constructor" is not a criterion.
	const CRITERION_NAMES = Object.assign(Object.create(null), Object.fromEntries(WorkbenchUtils.wcagCriteria.map(entry => [entry.value, entry.text])));

	function criterionSortKey(criterion) {
		return String(criterion).split('.').map(part => Number(part) || 0);
	}

	function compareCriteria(a, b) {
		const aa = criterionSortKey(a);
		const bb = criterionSortKey(b);
		for (let i = 0; i < 3; i++) {
			if ((aa[i] || 0) !== (bb[i] || 0)) return (aa[i] || 0) - (bb[i] || 0);
		}
		return 0;
	}

	// The question set the derivation reads. A caller composing question
	// packs supplies its effective set; without one the shared bank is the
	// set.
	function effectiveQuestionSet(questionSet) {
		return questionSet && typeof questionSet === 'object' ? questionSet : AuditQuestionBank;
	}

	// The criteria a check's failing answer fails under this question set.
	function failedBy(questionSet, questionId) {
		const codes = questionSet.failingCriteriaFor ? questionSet.failingCriteriaFor(questionId)
			: AuditQuestionBank.failingCriteriaFor(questionId, questionSet.questionCriteriaMap[questionId] || []);
		return codes.filter(code => !isLevelAaa(code));
	}

	function questionIndex(questionSet) {
		const index = {};
		Object.values(questionSet.checklistConfig).forEach(questions => {
			(questions || []).forEach(question => {
				index[question.id] = question;
				const followUp = question.subQuestion;
				if (followUp && followUp.id) index[followUp.id] = Object.assign({}, followUp, { parent: question.id });
			});
		});
		return index;
	}

	// A stored criterion may carry its code only in its text, and one text can
	// name several, so every known code in it is read. Where none is known the
	// first field stands as it is. generate_statement.py criterion_codes is the
	// same rule.
	function criterionCodes(entry) {
		const fields = typeof entry === 'string' ? [entry] : [entry && entry.wcag, entry && entry.wcagText, entry && entry.text];
		const read = fields
			.flatMap(value => (typeof value === 'string' && value.match(/\d+\.\d+(?:\.\d+)?/g)) || [])
			.filter(value => CRITERION_NAMES[value]);
		return read.length ? read : [typeof fields[0] === 'string' ? fields[0].trim() : ''];
	}

	// Every criterion in the finding's list, and every known one its own fields
	// name. Beside a known criterion, a field that names none adds nothing.
	function findingCriteriaCodes(finding) {
		const listed = Array.isArray(finding.wcagCriteria) ? finding.wcagCriteria.flatMap(criterionCodes).filter(Boolean) : [];
		const own = criterionCodes(finding);
		const hasKnown = listed.some(code => CRITERION_NAMES[code]);
		return [...new Set([...listed, ...(hasKnown ? own.filter(code => CRITERION_NAMES[code]) : own)])]
			.filter(code => code && !isLevelAaa(code));
	}

	// The result set by hand for a criterion, or an empty string. An entry
	// without a recognised result decides nothing, nor does one at Level AAA.
	function recordedHandResult(audit, code) {
		if (isLevelAaa(code)) return '';
		const results = plainMap(audit?.criterionResults);
		const result = Object.prototype.hasOwnProperty.call(results, code) ? results[code]?.result : '';
		return ['pass', 'fail', 'na'].includes(result) ? result : '';
	}

	// The same, less a result that still waits for the auditor to confirm it.
	function handResult(audit, code) {
		return WorkbenchUtils.criterionResultPending(audit, code) ? '' : recordedHandResult(audit, code);
	}

	function plainMap(value) {
		return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
	}

	// Who controls a planned fix. A stored value outside this list is read as
	// not recorded.
	const FIX_CONTROLLERS = Object.freeze(['organisation', 'supplier', 'shared']);

	// The criteria the auditor has taken out of the statement, by the stable
	// key of the source they were mapped from: `check:<questionId>` or
	// `finding:<id>`. The audit still records each one as failing; only the
	// statement's lists leave it out.
	function criteriaExclusionsOf(statement) {
		const held = plainMap(statement.criteriaExclusions);
		const out = {};
		Object.keys(held).forEach(key => {
			const codes = (Array.isArray(held[key]) ? held[key] : [])
				.map(code => String(code || '').trim()).filter(Boolean);
			if (codes.length) out[key] = codes;
		});
		return out;
	}

	// The optional plan recorded against an issue, read from the first of its
	// sources that carries one. Keep the date as recorded.
	function issuePlanFor(statement, sourceKeys, show) {
		const held = plainMap(statement.issuePlans);
		for (const key of sourceKeys) {
			const stored = plainMap(held[key]);
			const date = String(stored.plannedFix || '');
			const plan = {
				plannedFix: show === 'words' ? date.trim() : date,
				controlledBy: FIX_CONTROLLERS.includes(stored.controlledBy) ? stored.controlledBy : '',
				sentence: String(stored.sentence || '').trim(),
			};
			if (plan.plannedFix.trim() || plan.controlledBy || plan.sentence) return plan;
		}
		return null;
	}

	function issuePlanDate(plan, show) {
		return WorkbenchUtils.fixDateDisplay(plan?.plannedFix, show).text;
	}

	function issuePlanSentenceFits(plan, show) {
		if (show === 'none') return false;
		const date = issuePlanDate(plan, show);
		return show === 'words' || !date || plan.sentence.includes(date);
	}

	// A saved sentence can contain an earlier date. Use the recorded plan
	// while the sentence cannot print in the selected format.
	function issuePlanSentences(plan, show = 'words') {
		if (!plan) return [];
		if (plan.sentence && issuePlanSentenceFits(plan, show)) return [plan.sentence];
		const sentences = [];
		const { text, fits } = WorkbenchUtils.fixDateDisplay(plan.plannedFix, show);
		if (text) sentences.push(`We plan to fix this ${show === 'quarter' && fits ? text : `by ${text}`}.`);
		if (plan.controlledBy === 'supplier') sentences.push('This fix depends on our supplier.');
		if (plan.controlledBy === 'shared') sentences.push('This fix depends on us and on our supplier.');
		return sentences;
	}

	// The statement's list of issues: one per distinct problem description,
	// with every criterion that description fails gathered beneath it, so a
	// description mapped to five criteria is written once. The page, the Word
	// document and the Workbench's per-issue panel all read this one list. A
	// criterion with no description yet keeps its own placeholder entry, so
	// each one still asks the auditor for a description. A criterion the
	// auditor has unticked moves from `criteria` to `untickedCriteria`; an
	// issue with every criterion unticked keeps its description.
	function deriveStatementIssues(rawCriteria, exclusions, statement, fixDateShow) {
		const excluded = (source, code) => (exclusions[source.key] || []).includes(code);
		const plans = plainMap(statement.issuePlans);
		const issues = [];
		const byDescription = new Map();
		rawCriteria.forEach(raw => {
			const worded = raw.sources.filter(source => (source.kind === 'check' || source.kind === 'decision') && source.text)
				.concat(raw.sources.filter(source => source.kind === 'finding' && source.text));
			if (!worded.length) {
				if (raw.sources.some(source => !excluded(source, raw.criterion))) {
					issues.push({ key: `criterion:${raw.criterion}`, sourceKeys: [], description: '', placeholder: true,
						carried: raw.sources.every(source => source.carried), codes: new Map([[raw.criterion, { entry: pickCriterion(raw), listed: true }]]) });
				}
				return;
			}
			worded.forEach(source => {
				let issue = byDescription.get(source.text);
				if (!issue) {
					issue = { key: '', sourceKeys: [], planKeys: [], description: source.text, placeholder: false, carried: true, codes: new Map() };
					byDescription.set(source.text, issue);
					issues.push(issue);
				}
				if (source.key && !issue.sourceKeys.includes(source.key)) issue.sourceKeys.push(source.key);
				if (!source.carried) issue.carried = false;
				// A source with an entry of its own, an empty one included, was
				// decided by the auditor, so it takes no related check's plan.
				const related = source.planKeys || [];
				if (!Object.prototype.hasOwnProperty.call(plans, source.key)) issue.planKeys.push(...related);
				if (issuePlanFor(statement, related, fixDateShow)) issue.inheritsPlan = true;
				const state = issue.codes.get(raw.criterion) || { entry: pickCriterion(raw), listed: false };
				if (!excluded(source, raw.criterion)) state.listed = true;
				issue.codes.set(raw.criterion, state);
			});
		});
		return issues.map(issue => {
			const states = Array.from(issue.codes.values());
			const plan = issue.placeholder ? null : issuePlanFor(statement, issue.sourceKeys.concat(issue.planKeys), fixDateShow);
			const out = {
				key: issue.key || issue.sourceKeys[0] || `text:${issue.description}`,
				sourceKeys: issue.sourceKeys,
				description: issue.description,
				placeholder: issue.placeholder,
				criteria: states.filter(state => state.listed).map(state => state.entry),
				untickedCriteria: states.filter(state => !state.listed).map(state => state.entry),
				planSentences: issuePlanSentences(plan, fixDateShow),
			};
			if (plan) out.plan = plan;
			if (issue.carried) out.carriedFailure = true;
			if (issue.inheritsPlan) out.inheritsPlan = true;
			return out;
		});
	}

	function findingsMissingFromStatement(audit, questionSet, derived = deriveStatementData(audit, questionSet)) {
		const listed = new Set(derived.failingCriteria.map(entry => entry.criterion));
		const handWritten = handWrittenFindingCodes(audit);
		return WorkbenchUtils.wcagCriteria
			.filter(({ value }) => handWritten.has(value) && !listed.has(value) && !handResult(audit, value))
			.map(({ value, text }) => ({ criterion: value, name: text }));
	}

	function handWrittenFindingCodes(audit) {
		return new Set((Array.isArray(audit?.findings) ? audit.findings : [])
			.filter(finding => finding && finding.section !== 'p1-automated')
			.flatMap(findingCriteriaCodes));
	}

	// ---- Content people can add ----
	// The entries the auditor logged, while the audit says people can add
	// content. An entry with no kind the bank knows says nothing.
	function loggedPeopleContent(audit, questionSet) {
		const details = plainMap(audit?.projectDetails);
		if (WorkbenchUtils.peopleCanAdd(details) !== 'yes' || !Array.isArray(details.peopleContent)) return [];
		const known = contentKindsOf(questionSet).map(kind => kind.id);
		return details.peopleContent
			.filter(entry => entry && typeof entry === 'object' && Array.isArray(entry.kinds))
			.map(entry => ({ ...entry, kinds: known.filter(id => entry.kinds.includes(id)) }))
			.filter(entry => entry.kinds.length);
	}

	function contentKindsOf(questionSet) {
		return effectiveQuestionSet(questionSet).contentKinds || AuditQuestionBank.contentKinds;
	}

	function capabilitiesOfKind(kind, questionSet) {
		return (effectiveQuestionSet(questionSet).authoringCapabilities || [])
			.filter(capability => kind.capabilities.includes(capability.id));
	}

	// The capabilities people have on this website: the ones declared for the
	// audit and the ones the logged kinds stand for.
	function peopleContentCapabilities(audit, questionSet) {
		const details = plainMap(audit?.projectDetails);
		if (WorkbenchUtils.peopleCanAdd(details) !== 'yes') return [];
		const ids = new Set(Array.isArray(details.contentAuthoringCapabilities) ? details.contentAuthoringCapabilities : []);
		const logged = new Set(loggedPeopleContent(audit, questionSet).flatMap(entry => entry.kinds));
		contentKindsOf(questionSet).filter(kind => logged.has(kind.id)).forEach(kind => kind.capabilities.forEach(id => ids.add(id)));
		return (effectiveQuestionSet(questionSet).authoringCapabilities || []).filter(capability => ids.has(capability.id));
	}

	// The report wording a check is offered for the content people can add, one
	// sentence for each group of people who can add it. Nothing here answers
	// the check.
	function peopleContentSuggestion(audit, questionSet, questionId) {
		const bank = effectiveQuestionSet(questionSet);
		const kinds = contentKindsOf(bank);
		const contributors = bank.contentContributors || AuditQuestionBank.contentContributors;
		const groups = new Map();
		loggedPeopleContent(audit, bank).forEach(entry => {
			const specs = kinds.filter(kind => entry.kinds.includes(kind.id))
				.flatMap(kind => capabilitiesOfKind(kind, bank))
				.flatMap(capability => capability.questions)
				.filter(question => question.id === questionId && question.suggestion);
			if (!specs.length) return;
			const who = contributors.find(option => option.id === entry.who) || null;
			const template = entry.pictureText === 'no' && specs[0].suggestionNoText ? specs[0].suggestionNoText : specs[0].suggestion;
			const key = `${who ? who.id : ''}|${template}`;
			if (!groups.has(key)) groups.set(key, { subject: who ? who.subject : 'People', template, pages: [] });
			const pages = groups.get(key).pages;
			if (!pages.includes(entry.pageId)) pages.push(entry.pageId);
		});
		return [...groups.values()].map(({ subject, template, pages }) => {
			const names = pages.filter(id => id !== 'site-wide').map(id => WorkbenchUtils.pageNameFrom(audit.samplePages, id)).filter(Boolean);
			const where = pages.includes('site-wide') ? 'across the site' : (names.length ? `on ${WorkbenchUtils.joinWords(names)}` : '');
			return template.replace('{who}', () => subject).replace(where ? '{where}' : ' {where}', () => where);
		}).join(' ');
	}

	// What the statement says about the content people can add: one entry for
	// each logged kind, with its usual line, if any, and the criteria its
	// checks decide.
	// Documents bear on their criterion without deciding it, so a kind whose
	// checks decide none names the ones they relate to.
	function deriveContentPeopleAdd(audit, questionSet) {
		const bank = effectiveQuestionSet(questionSet);
		const logged = new Set(loggedPeopleContent(audit, bank).flatMap(entry => entry.kinds));
		return contentKindsOf(bank).filter(kind => logged.has(kind.id)).map(kind => {
			const ids = capabilitiesOfKind(kind, bank).flatMap(capability => capability.questions.map(question => question.id));
			const codesFrom = read => [...new Set(ids.flatMap(read))].filter(code => !isLevelAaa(code)).sort(compareCriteria);
			const decided = bank.decidedCriteria ? codesFrom(id => bank.decidedCriteria(id)) : [];
			const codes = decided.length ? decided : codesFrom(id => bank.questionCriteriaMap[id] || []);
			return { kind: kind.id, line: kind.line, criteria: codes.map(code => ({ criterion: code, name: CRITERION_NAMES[code] || code })) };
		});
	}

	function deriveStatementData(auditData, questionSet, reportDates = auditData?.contentProfile?.reportDates) {
		const bank = effectiveQuestionSet(questionSet);
		const audit = auditData && typeof auditData === 'object' ? auditData : {};
		const statement = plainMap(audit.statement);
		const fixDateShow = WorkbenchUtils.reportDatesInForce({}, reportDates).fixes.show;
		const exclusions = criteriaExclusionsOf(statement);
		const questions = questionIndex(bank);
		const criteria = Object.create(null);
		const ensure = code => {
			if (!criteria[code]) {
				criteria[code] = {
					criterion: code,
					name: CRITERION_NAMES[code] || code,
					sources: [],
				};
			}
			return criteria[code];
		};

		(Array.isArray(audit.findings) ? audit.findings : [])
			.filter(finding => finding && finding.section === 'p1-automated')
			.forEach(finding => {
				const description = String(finding.description || '').trim();
				const findingId = finding.id === undefined || finding.id === null ? '' : String(finding.id);
				const key = findingId ? `finding:${findingId}` : (description ? `text:${description}` : '');
				findingCriteriaCodes(finding).forEach(code => {
					ensure(code).sources.push({ kind: 'finding', key, text: description, findingId, carried: WorkbenchUtils.isCarriedFailure(audit, 'finding', findingId) });
				});
			});

		const unmappedFailingChecks = [];
		// Failing checks that bear on a criterion without deciding it. None
		// is a failure of that criterion, so none enters the statement's
		// list; the auditor decides each by setting the criterion's result.
		const relatedFailingChecks = [];
		Object.entries(WorkbenchUtils.offeredChecklist(audit.checklist, questions)).forEach(([questionId, answer]) => {
			const config = questions[questionId];
			if (!config || !config.failOn || !answer || answer.answer !== config.failOn) return;
			const record = {
				questionId,
				questionText: String(config.text || ''),
				reportText: String(answer.reportText || '').trim(),
				...(WorkbenchUtils.isCopiedAnswer(audit, questionId) ? { carriedFailure: true } : {}),
			};
			const mapped = failedBy(bank, questionId);
			if (!mapped.length) {
				const related = bank.questionCriteriaMap[questionId] || [];
				if (!related.length) unmappedFailingChecks.push(record);
				const open = related.filter(code => !isLevelAaa(code)).sort(compareCriteria);
				if (open.length) {
					const plan = issuePlanFor(statement, [`check:${questionId}`], fixDateShow);
					relatedFailingChecks.push({
						...record,
						criteria: open.map(code => ({ criterion: code, name: CRITERION_NAMES[code] || code })),
						...(plan ? { plan } : {}),
					});
				}
				return;
			}
			mapped.forEach(code => {
				ensure(code).sources.push({ kind: 'check', key: `check:${questionId}`, text: record.reportText, record, carried: record.carriedFailure });
			});
		});

		Object.entries(plainMap(audit.criterionResults)).forEach(([code, entry]) => {
			if (!CRITERION_NAMES[code] || !handResult(audit, code)) return;
			if (entry.result !== 'fail') delete criteria[code];
			else {
				// The fix planned for a check the auditor decided on stays with it.
				const planKeys = relatedFailingChecks.filter(check => check.criteria.some(item => item.criterion === code))
					.map(check => `check:${check.questionId}`);
				ensure(code).sources.push({ kind: 'decision', key: 'criterion:' + code, text: entry.reason, planKeys,
					carried: Array.isArray(audit.retest?.copiedAnswers) && WorkbenchUtils.criterionResultCarried(audit, code) });
			}
		});

		const rawCriteria = Object.values(criteria)
			.sort((a, b) => compareCriteria(a.criterion, b.criterion));

		// One published entry per criterion from the sources that still list
		// it. `automatedFindings` names the findings behind the automated
		// descriptions, so a description can be traced to its source.
		const publish = (raw, sources) => {
			const automated = [];
			const automatedFindings = [];
			sources.filter(source => source.kind === 'finding').forEach(source => {
				if (source.text && !automated.includes(source.text)) automated.push(source.text);
				if (source.findingId) automatedFindings.push({ findingId: source.findingId, description: source.text,
					...(source.carried ? { carriedFailure: true } : {}) });
			});
			return {
				criterion: raw.criterion,
				name: raw.name,
				automated,
				manual: sources.filter(source => source.kind === 'check').map(source => source.record),
				automatedFindings,
				...(sources.every(source => source.carried) ? { carriedFailure: true } : {}),
				...(handResult(audit, raw.criterion) ? { handSet: audit.criterionResults[raw.criterion] } : {}),
			};
		};
		const listed = raw => raw.sources.filter(source => !(exclusions[source.key] || []).includes(raw.criterion));

		// What the statement lists: the failing criteria less the ones the
		// auditor has unticked.
		const failingCriteria = rawCriteria
			.filter(raw => listed(raw).length)
			.map(raw => publish(raw, listed(raw)));

		// What the audit records as failing, whatever the statement lists.
		// The retest comparison and its snapshot read this list, so unticking
		// a criterion never reads as fixing it.
		const auditFailingCriteria = rawCriteria.map(pickCriterion);

		// Criteria failing only on what a retest carried over, with no record
		// that any of it was checked again.
		const checkedThisAudit = (source, code) => {
			if (source.kind === 'decision') return !WorkbenchUtils.criterionResultCarried(audit, code);
			if (source.kind === 'check' && source.carried) return false;
			return WorkbenchUtils.retestIssueRechecked(audit, source.kind, source.kind === 'finding' ? source.findingId : source.record.questionId);
		};
		const carriedCriteria = new Set(!audit.retest ? [] : rawCriteria
			.filter(raw => !raw.sources.some(source => checkedThisAudit(source, raw.criterion)))
			.map(raw => raw.criterion));

		const issues = deriveStatementIssues(rawCriteria, exclusions, statement, fixDateShow);
		const printsPlan = (criteria, plan) => {
			const keys = criteria.filter(({ criterion }) => handResult(audit, criterion) === 'fail').map(({ criterion }) => 'criterion:' + criterion);
			return issues.some(issue => issue.criteria.length && issue.sourceKeys.some(key => keys.includes(key))
				&& JSON.stringify(issue.plan) === JSON.stringify(plan));
		};
		const untickedCriteria = issues.reduce((total, issue) => total + issue.untickedCriteria.length, 0);

		const notAssessedCriteria = AUDITED_CRITERIA
			.filter(entry => !recordedHandResult(audit, entry.value) && !(bank.criterionQuestionMap[entry.value] || []).length)
			.map(entry => ({ criterion: entry.value, name: entry.text }));

		// Hand-written findings never enter the statement's own list, so a
		// criterion one names stays undecided until the audit fails it or a
		// result is set by hand. While any is undecided the statement cannot
		// claim full compliance.
		const recorded = new Set(rawCriteria.map(raw => raw.criterion));
		const handWritten = handWrittenFindingCodes(audit);
		const undecidedCriteria = AUDITED_CRITERIA
			.filter(entry => handWritten.has(entry.value) && !recorded.has(entry.value) && !handResult(audit, entry.value))
			.map(entry => ({ criterion: entry.value, name: entry.text }));

		const coverage = deriveCoverage(audit, bank);
		// Criteria the audit has not finished testing: no full compliance
		// claim can rest on them.
		const openCriteria = coverage.criteria
			.filter(row => OPEN_STATUSES.includes(row.status))
			.map(pickCriterion);

		const retestComparison = compareWithBase(audit, auditFailingCriteria, coverage, carriedCriteria);

		const derived = {
			failingCriteria,
			auditFailingCriteria,
			openCriteria,
			issues,
			unmappedFailingChecks,
			// A check waits while any of its criteria has no result. A plan the
			// list already prints with the check's problem is left off it here.
			relatedFailingChecks: relatedFailingChecks
				.map(({ plan, ...check }) => ({
					...check,
					criteria: check.criteria.filter(({ criterion }) => !handResult(audit, criterion)),
					...(plan && !printsPlan(check.criteria, plan) ? { plan } : {}),
				}))
				.filter(check => check.criteria.length),
			notAssessedCriteria,
			undecidedCriteria,
			retestComparison,
			changelog: deriveStatementChangelog(audit, retestComparison),
			contentPeopleAdd: deriveContentPeopleAdd(audit, bank),
			counts: {
				failingCriteria: failingCriteria.length,
				auditFailingCriteria: auditFailingCriteria.length,
				openCriteria: openCriteria.length,
				untickedCriteria,
				unmappedFailingChecks: unmappedFailingChecks.length,
				notAssessedCriteria: notAssessedCriteria.length,
				undecidedCriteria: undecidedCriteria.length,
			},
		};
		derived.auditCheck = statementAuditCheck(derived, audit);
		return derived;
	}

	// A check value over what decides a full compliance claim: the audit's
	// findings, answers and hand-set results, whether a retest carried each
	// result over, and the lists derived from them.
	// The Word generators read the lists from the export, so the value shows
	// when a file was edited or damaged after the Workbench wrote it. It
	// catches accidents and hand edits; it is not a signature.
	// generate_statement.py statement_audit_check is the same rule.
	function statementAuditCheck(statementData, audit) {
		const data = plainMap(statementData);
		const source = plainMap(audit);
		const codesOf = list => (Array.isArray(list)
			? list.map(entry => (typeof entry?.criterion === 'string' ? entry.criterion : '?')).sort().join(' ')
			: 'none');
		const findings = (Array.isArray(source.findings) ? source.findings : []).filter(Boolean)
			.map(finding => `finding ${finding.section === 'p1-automated' ? 'automated' : 'written'} ${findingCriteriaCodes(finding).sort().join(' ')}`);
		const copied = Array.isArray(source.retest?.copiedAnswers) ? source.retest.copiedAnswers : [];
		const checked = Array.isArray(source.retest?.recheckedIssues?.checks) ? source.retest.recheckedIssues.checks : [];
		const answers = Object.entries(plainMap(source.checklist))
			.filter(([, entry]) => entry && typeof entry.answer === 'string' && entry.answer)
			.map(([id, entry]) => `answer ${id} ${entry.answer}${copied.includes(id) && !checked.includes(id) ? ' carried' : ''}`);
		const results = Object.keys(CRITERION_NAMES)
			.filter(code => recordedHandResult(source, code))
			.map(code => `result ${code} ${recordedHandResult(source, code)}${WorkbenchUtils.criterionResultCarried(source, code) ? ' carried' : ''}`);
		const issues = Array.isArray(data.issues)
			? [...new Set(data.issues.flatMap(issue => (Array.isArray(issue?.criteria) ? issue.criteria : []))
				.map(entry => (typeof entry?.criterion === 'string' ? entry.criterion : '?')))].sort().join(' ')
			: 'none';
		const lines = [
			...findings.sort(),
			...answers.sort(),
			...results.sort(),
			`audit ${codesOf(data.auditFailingCriteria)}`,
			`failing ${codesOf(data.failingCriteria)}`,
			`undecided ${codesOf(data.undecidedCriteria)}`,
			`open ${codesOf(data.openCriteria)}`,
			`issues ${issues}`,
		].join('\n');
		// 32-bit FNV-1a over UTF-16 code units.
		let hash = 0x811c9dc5;
		for (let i = 0; i < lines.length; i++) hash = Math.imul(hash ^ lines.charCodeAt(i), 0x01000193);
		return (hash >>> 0).toString(16).padStart(8, '0');
	}

	// Whether an export's statement data was derived from the audit beside it.
	function statementDataMatchesAudit(statementData, audit) {
		return plainMap(statementData).auditCheck === statementAuditCheck(statementData, audit);
	}

	function pickCriterion(entry) {
		return { criterion: entry.criterion, name: entry.name };
	}

	// The retest's changed-since-last-year comparison: the provenance
	// layer's failing-criteria snapshot (last year's side, fixed when the
	// retest started) against this audit's current derivation. Both sides are
	// what the audit records as failing, not what the statement lists. A
	// criterion counts as fixed only once this audit has tested it and passed
	// it or found it not applicable, and as still or newly failing only once
	// an issue behind it was checked again or its result was set this year;
	// until then a criterion from the base has not been re-tested.
	// Null for an audit that is not a retest.
	function deriveRetestComparison(auditData, questionSet) {
		return deriveStatementData(auditData, questionSet).retestComparison;
	}

	function compareWithBase(audit, currentFailingCriteria, coverage, carriedCriteria) {
		const retest = audit.retest;
		if (!retest || typeof retest !== 'object' || !Array.isArray(retest.baseFailingCriteria)) return null;
		const base = retest.baseFailingCriteria
			.filter(entry => entry && typeof entry === 'object' && String(entry.criterion || '').trim())
			.filter(entry => !isLevelAaa(entry.criterion))
			.map(entry => {
				const criterion = String(entry.criterion).trim();
				return {
					criterion,
					name: String(entry.name || '').trim() || CRITERION_NAMES[criterion] || criterion,
				};
			});
		const current = currentFailingCriteria.map(pickCriterion);
		const baseCodes = new Set(base.map(entry => entry.criterion));
		const currentCodes = new Set(current.map(entry => entry.criterion));
		const newlyFailing = current.filter(entry => !baseCodes.has(entry.criterion) && !carriedCriteria.has(entry.criterion));
		const stillFailing = current.filter(entry => baseCodes.has(entry.criterion) && !carriedCriteria.has(entry.criterion));
		const cleared = new Set(coverage.criteria
			.filter(row => row.status === 'passing' || row.status === 'na')
			.map(row => row.criterion));
		const settled = new Set(stillFailing.map(entry => entry.criterion));
		const others = base.filter(entry => !settled.has(entry.criterion))
			.sort((a, b) => compareCriteria(a.criterion, b.criterion));
		const isFixed = entry => !currentCodes.has(entry.criterion) && cleared.has(entry.criterion);
		const fixed = others.filter(isFixed);
		const notRetested = others.filter(entry => !isFixed(entry));
		return {
			baseFileName: String(retest.baseFileName || ''),
			baseExportedAt: String(retest.baseExportedAt || ''),
			baseAuditDate: String(retest.baseAuditDate || ''),
			startedAt: String(retest.startedAt || ''),
			newlyFailing,
			fixed,
			stillFailing,
			notRetested,
			counts: {
				newlyFailing: newlyFailing.length,
				fixed: fixed.length,
				stillFailing: stillFailing.length,
				notRetested: notRetested.length,
			},
		};
	}

	function normaliseCriterionList(value) {
		return (Array.isArray(value) ? value : [])
			.filter(item => item && typeof item === 'object' && String(item.criterion || '').trim())
			.map(item => {
				const criterion = String(item.criterion).trim();
				return { criterion, name: String(item.name || '').trim() || CRITERION_NAMES[criterion] || criterion };
			});
	}

	// The statement's changelog: entries frozen into the statement by
	// earlier retests, plus this retest's live entry derived from the
	// comparison. Chronological, so renderers show the newest first. The
	// live entry is frozen into the stored list when the *next* retest
	// starts from this audit's export — its outcome keeps moving until then.
	function deriveStatementChangelog(auditData, comparison) {
		const audit = auditData && typeof auditData === 'object' ? auditData : {};
		const statement = audit.statement && typeof audit.statement === 'object' ? audit.statement : {};
		const entries = (Array.isArray(statement.changelog) ? statement.changelog : [])
			.filter(entry => entry && typeof entry === 'object')
			.map(entry => ({
				date: String(entry.date || '').trim(),
				fixed: normaliseCriterionList(entry.fixed),
				newlyFailing: normaliseCriterionList(entry.newlyFailing),
				stillFailing: Number(entry.stillFailing) || 0,
				notRetested: normaliseCriterionList(entry.notRetested),
				...(entry.incompleteRetest === true ? { incompleteRetest: true } : {}),
			}));
		if (comparison) {
			const pd = audit.projectDetails && typeof audit.projectDetails === 'object' ? audit.projectDetails : {};
			const copied = audit.retest?.copiedAnswers;
			const incompleteRetest = Array.isArray(copied)
				&& (comparison.notRetested.length || copied.some(id => !audit.checklist?.[id]?.answer || WorkbenchUtils.isCopiedAnswer(audit, id)));
			entries.push({
				date: String(statement.reviewedDate || statement.lastTestedDate || pd['audit-date'] || '').trim(),
				fixed: comparison.fixed,
				newlyFailing: comparison.newlyFailing,
				stillFailing: comparison.counts.stillFailing,
				notRetested: comparison.notRetested,
				...(incompleteRetest ? { incompleteRetest: true } : {}),
			});
		}
		return entries;
	}

	// ---- Coverage ----
	// Says plainly, for the current audit under the active question set,
	// what has been tested and what has not: one row per Level A
	// or AA criterion, plus practice checks that assess no criterion. A complete
	// answer may establish only one outcome. Related checks are counted
	// only for completion when no check can establish a pass.
	const COVERAGE_STATUSES = Object.freeze([
		'failing', 'passing', 'na', 'untested', 'partial', 'unanswered', 'not-assessed', 'needs-decision', 'not-retested',
	]);

	function criterionBasis(audit, code, questionSet) {
		const ids = effectiveQuestionSet(questionSet).criterionQuestionMap[code] || [];
		const answers = [...ids].sort().map(id => [id, audit.checklist?.[id]?.answer ?? null]);
		const findings = (audit.findings || []).filter(Boolean)
			.map(item => [item.id, findingCriteriaCodes(item).sort()])
			.filter(([, codes]) => codes.includes(code)).sort();
		return JSON.stringify([answers, findings]);
	}

	// The statuses of a criterion whose testing is unfinished, including one
	// the question set holds no check for and one its answers cannot settle.
	const OPEN_STATUSES = Object.freeze(['untested', 'partial', 'unanswered', 'not-assessed', 'needs-decision', 'not-retested']);

	function deriveCoverage(auditData, questionSet) {
		const bank = effectiveQuestionSet(questionSet);
		const audit = auditData && typeof auditData === 'object' ? auditData : {};
		const questions = questionIndex(bank);
		const checklist = audit.checklist && typeof audit.checklist === 'object' ? audit.checklist : {};

		const findingCounts = {};
		const currentFindingCounts = {};
		const manualFindings = new Set();
		(Array.isArray(audit.findings) ? audit.findings : [])
			.filter(Boolean)
			.forEach(finding => {
				findingCriteriaCodes(finding).forEach(code => {
					findingCounts[code] = (findingCounts[code] || 0) + 1;
					if (!WorkbenchUtils.isCarriedFailure(audit, 'finding', finding.id)) {
						currentFindingCounts[code] = (currentFindingCounts[code] || 0) + 1;
					}
					if (!WorkbenchUtils.toolReported(finding)) manualFindings.add(code);
				});
			});

		const criteria = AUDITED_CRITERIA.map(entry => {
			const criterion = entry.value;
			const questionIds = (bank.criterionQuestionMap[criterion] || []).filter(id => questions[id]);
			const kind = id => (bank.linkKind || AuditQuestionBank.linkKind)(criterion, id);
			const checks = questionIds.filter(id => kind(id) !== 'related');
			const progressChecks = checks.length ? checks : questionIds;
			const canPass = checks.some(id => ['decides', 'passes-only'].includes(kind(id)));
			const decides = checks.filter(id => kind(id) === 'decides');
			const failureQuestionIds = checks.filter(id =>
				(bank.failingCriteriaFor || AuditQuestionBank.failingCriteriaFor)(id, [criterion]).length);
			const findingCount = findingCounts[criterion] || 0;
			const row = {
				criterion,
				name: entry.text,
				questionIds,
				failureQuestionIds,
				decisionChecks: [],
				checkIds: progressChecks,
				questionCount: progressChecks.length,
				answered: 0,
				failingChecks: 0,
				passingChecks: 0,
				naChecks: 0,
				untestedChecks: 0,
				needsReasonChecks: 0,
				combinationGaps: 0,
				untestedReasons: [],
				findingCount,
				hasManualFinding: manualFindings.has(criterion),
			};
			if (!questionIds.length && !findingCount && AuditQuestionBank.criterionQuestionMap[criterion]?.length) {
				row.status = 'not-assessed';
				return row;
			}
			let scoredAnswers = 0;
			let decided = 0;
			let passed = 0;
			let alternativePassed = false;
			let copiedChecks = 0;
			let copiedFailures = 0;
			progressChecks.forEach(id => {
				const config = questions[id];
				const record = checklist[id];
				if (WorkbenchUtils.isCopiedAnswer(audit, id)) {
					copiedChecks += 1;
					if (record.answer === config.failOn && failureQuestionIds.includes(id)) copiedFailures += 1;
					return;
				}
				const completeness = WorkbenchUtils.answerCompleteness(record, config);
				if (completeness === 'answered') row.answered += 1;
				if (kind(id) === 'related') return;
				if (completeness === 'needs-reason') {
					row.needsReasonChecks += 1;
					return;
				}
				if (completeness !== 'answered') return;
				const answer = record.answer;
				if (kind(id) === 'flags' && answer !== config.failOn && answer !== WorkbenchUtils.NOT_TESTED_ANSWER) return;
				scoredAnswers += 1;
				if (answer === WorkbenchUtils.NOT_TESTED_ANSWER) {
					row.untestedChecks += 1;
					const reason = WorkbenchUtils.notTestedReason(record);
					if (!row.untestedReasons.includes(reason)) row.untestedReasons.push(reason);
					return;
				}
				const fails = config.failOn && answer === config.failOn;
				if (fails && failureQuestionIds.includes(id)) row.failingChecks += 1;
				if (kind(id) === 'decides') {
					decided += 1;
					if (answer === 'na') row.naChecks += 1;
					else if (!fails) passed += 1;
				} else if (fails && ['passes-only', 'flags'].includes(kind(id))) {
					row.decisionChecks.push(id);
				} else if (kind(id) === 'passes-only' && answer !== 'na') alternativePassed = true;
				if (!fails && answer !== 'na' && kind(id) !== 'fails-only') row.passingChecks += 1;
				if (answer !== 'na') row.combinationGaps += WorkbenchUtils.normaliseCombinationGaps(record.untestedCombinations).length;
			});
			if (copiedChecks) row.copiedChecks = copiedChecks;
			row.failingChecks += copiedFailures;
			if (row.failingChecks || findingCount) {
				row.status = 'failing';
				if (row.failingChecks === copiedFailures && !currentFindingCounts[criterion]) row.carriedFailure = true;
			}
			else if (row.decisionChecks.length) row.status = 'needs-decision';
			else if (row.untestedChecks) row.status = 'untested';
			else if (row.needsReasonChecks) row.status = 'partial';
			else if (decides.length && decided === decides.length) row.status = passed || alternativePassed ? 'passing' : 'na';
			else if (!decides.length && alternativePassed) row.status = 'passing';
			else if (canPass && !copiedChecks && checks.every(id => checklist[id]?.answer === 'na')) row.status = 'na';
			else if (!canPass && !copiedChecks && questionIds.every(id => WorkbenchUtils.answerCompleteness(checklist[id], questions[id]) === 'answered')) row.status = 'needs-decision';
			else if (copiedChecks) row.status = 'not-retested';
			else if (scoredAnswers) row.status = 'partial';
			else row.status = 'unanswered';
			if (row.status === 'needs-decision') {
				const copy = coverageCopy();
				const names = row.decisionChecks.map(id => questions[id].shortName || questions[id].text || id);
				row.decisionReason = names.join(', ') || copy?.decisionReason;
				row.decisionText = [copy?.statuses[row.status], row.decisionReason].filter(Boolean).join(' – ');
			} else row.decisionChecks = [];
			return row;
		});

		// Practice checks: answerable questions that assess no criterion
		// under this question set. Their failures never enter the
		// statement's criterion list, so the coverage view is where they
		// stay visible.
		const practice = { total: 0, answered: 0, failing: 0, failingChecks: [] };
		Object.entries(questions).forEach(([questionId, config]) => {
			if (!config || config.type || !config.failOn) return;
			if ((bank.questionCriteriaMap[questionId] || []).length) return;
			if (!WorkbenchUtils.followUpOffered(questionId, checklist, questions)) return;
			practice.total += 1;
			const record = checklist[questionId];
			if (WorkbenchUtils.isCopiedAnswer(audit, questionId)) {
				practice.copied = (practice.copied || 0) + 1;
				if (record.answer === config.failOn) {
					practice.failing += 1;
					practice.failingChecks.push({ questionId, questionText: String(config.text || ''), carriedFailure: true });
				}
				return;
			}
			if (!WorkbenchUtils.isAnswerComplete(record, config)) return;
			const answer = record.answer;
			practice.answered += 1;
			if (answer === config.failOn) {
				practice.failing += 1;
				practice.failingChecks.push({ questionId, questionText: String(config.text || '') });
			}
		});

		const retest = Array.isArray(audit.retest?.copiedAnswers);
		const counts = Object.fromEntries(COVERAGE_STATUSES.filter(status => retest || status !== 'not-retested').map(status => [status, 0]));
		criteria.forEach(row => {
			const entry = recordedHandResult(audit, row.criterion) && audit.criterionResults[row.criterion];
			if (entry) {
				const { result, reason, basis } = entry;
				const lookAgain = criterionBasis(audit, row.criterion, bank) !== basis;
				row.workedOut = row.status;
				const carried = WorkbenchUtils.criterionResultCarried(audit, row.criterion);
				const pending = WorkbenchUtils.criterionResultPending(audit, row.criterion);
				row.handSet = { result, reason, lookAgain: lookAgain || carried, ...(carried ? { carried } : {}), ...(pending ? { pending } : {}) };
				row.manualText = coverageCopy().manual.record(reason);
				if (!pending) {
					if (retest && result === 'fail' && carried && (row.status !== 'failing' || row.carriedFailure)) row.carriedFailure = true;
					else delete row.carriedFailure;
					row.status = { pass: 'passing', fail: 'failing', na: 'na' }[result];
				}
				else if (row.status !== 'failing') {
					row.status = 'needs-decision';
					row.decisionReason = coverageCopy().manual.carried;
					row.decisionText = row.decisionReason;
				}
			}
			counts[row.status] += 1;
		});
		return { criteria, practiceChecks: practice, counts };
	}

	// The statement may claim full compliance only once every criterion has
	// been tested and none fails. Until then a stored "fully" publishes as
	// partially compliant; the Workbench offers the auditor the choice
	// between partially and not compliant.
	const COMPLIANCE_STATUSES = Object.freeze(['fully', 'partially', 'not']);

	function publishableComplianceStatus(requested, blockerCount) {
		const status = COMPLIANCE_STATUSES.includes(requested) ? requested : 'partially';
		return status === 'fully' && Number(blockerCount) > 0 ? 'partially' : status;
	}

	// How many criteria the audit has not finished testing. An export stamped
	// without the list says nothing about them, so it counts none.
	function recordedOpenCount(statementData) {
		const data = plainMap(statementData);
		return Array.isArray(data.openCriteria) ? data.openCriteria.length : 0;
	}

	// How many criteria keep the statement from claiming full compliance:
	// the failing ones, the ones a hand-written finding names with no
	// decision yet, and the ones not fully tested. A criterion a finding
	// names reads as failing in the coverage, so none is counted twice.
	function fullyCompliantBlockers(statementData) {
		const { undecidedCriteria } = plainMap(statementData);
		return recordedFailingCount(statementData) + (Array.isArray(undecidedCriteria) ? undecidedCriteria.length : 0)
			+ recordedOpenCount(statementData);
	}

	// How many criteria the audit records as failing, read from derived
	// statement data or the copy stamped on an export: the audit's own list
	// first, then the listed criteria, then the criteria under each issue.
	function recordedFailingCount(statementData) {
		const data = plainMap(statementData);
		if (Array.isArray(data.auditFailingCriteria)) return data.auditFailingCriteria.length;
		if (Array.isArray(data.failingCriteria)) return data.failingCriteria.length;
		const codes = new Set();
		(Array.isArray(data.issues) ? data.issues : []).forEach(issue => {
			(Array.isArray(issue && issue.criteria) ? issue.criteria : []).forEach(entry => {
				const code = String(entry && entry.criterion || '').trim();
				if (code) codes.add(code);
			});
		});
		return codes.size;
	}

	return Object.freeze({
		COMPLIANCE_STATUSES,
		publishableComplianceStatus,
		statementDataMatchesAudit,
		recordedFailingCount,
		fullyCompliantBlockers,
		recordedOpenCount,
		loggedPeopleContent,
		peopleContentCapabilities,
		peopleContentSuggestion,
		deriveStatementData,
		findingsMissingFromStatement,
		deriveRetestComparison,
		deriveStatementChangelog,
		criterionBasis,
		deriveCoverage,
		COVERAGE_STATUSES,
		OPEN_STATUSES,
		FIX_CONTROLLERS,
		issuePlanDate,
		issuePlanSentenceFits,
		issuePlanSentences,
		compareCriteria,
	});
}));
