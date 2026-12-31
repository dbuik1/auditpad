/* ============================================
   AUDITPAD — ACCESSIBILITY STATEMENT BUILDER
   ============================================
   Builds the accessibility statement from the audit's statement inputs
   and the derived failing-criteria evidence, following the GOV.UK model
   statement for the Public Sector Bodies (Websites and Mobile
   Applications) (No. 2) Accessibility Regulations 2018. The legally
   required sentences are reproduced exactly, and
   tests/js/smoke_statement_model_reference.js compares them with the
   stored copy of the GOV.UK wording in
   docs/reference/govuk-model-statement.json.
   Auditor-supplied content fills the rest; anything missing renders as
   a [bracketed placeholder] so an incomplete statement can never read
   as finished.
   Outputs a body-only HTML fragment (for pasting into a CMS) and a
   standalone page. Both accept optional adapted sections — custom
   sections and standing links an organisation publishes beyond the
   model — which render after the model's sections, inside HTML comment
   markers. UMD; loadable in the Workbench and in Node smokes. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./statement-data.js'), () => require('./report-content-contract.js').contract, require('./workbench-utils.js'));
	} else {
		root.FettleStatementHTML = factory(root.FettleStatementData, () => root.FettleReportContentContract, root.WorkbenchUtils);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (FettleStatementData, reportContentContract, WorkbenchUtils) {
	'use strict';

	if (!FettleStatementData) {
		throw new Error('statement-html.js needs statement-data.js loaded first');
	}

	if (!WorkbenchUtils) {
		throw new Error('statement-html.js needs workbench-utils.js loaded first');
	}

	const WCAG_URL = 'https://www.w3.org/TR/WCAG22/';
	const EASS_URL = 'https://www.equalityadvisoryservice.com/';
	const ECNI_URL = 'https://www.equalityni.org/';
	const REGULATIONS = 'Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018';
	const EU_DIRECTIVE = 'Directive (EU) 2016/2102 on the accessibility of the websites and mobile applications of public sector bodies';
	const STATEMENT_PRESETS = Object.freeze([
		Object.freeze({ id: 'uk-psbar-gb', label: 'UK public sector (Great Britain – PSBAR 2018)' }),
		Object.freeze({ id: 'uk-psbar-ni', label: 'UK public sector (Northern Ireland – PSBAR 2018)' }),
		Object.freeze({ id: 'eu-wad', label: 'EU public sector (Web Accessibility Directive / EN 301 549)' }),
		Object.freeze({ id: 'us-ada', label: 'US public and enterprise (ADA / Section 508)' }),
		Object.freeze({ id: 'voluntary', label: 'Voluntary / private sector / charity' }),
		Object.freeze({ id: 'custom', label: 'Custom statement template' }),
	]);
	// Where the content people add can sit: after each of these parts of the
	// statement, in the order the statement prints them.
	const PEOPLE_CONTENT_PLACES = Object.freeze(['nonAccessible', 'nonCompliance', 'disproportionateBurden', 'outOfScope', 'improvements', 'preparation']);
	const PRESET_IDS = Object.freeze(STATEMENT_PRESETS.map(p => p.id));

	function resolveStatementTemplate(statement, options) {
		const opts = isObject(options) ? options : {};
		const fromProfile = isObject(opts.statementTemplate) ? opts.statementTemplate : {};
		const fromStatement = isObject(statement && statement.template) ? statement.template : {};
		const raw = Object.assign({}, fromProfile, fromStatement);
		const preset = PRESET_IDS.includes(raw.preset) ? raw.preset : 'uk-psbar-gb';
		const isUkPsbar = preset === 'uk-psbar-gb' || preset === 'uk-psbar-ni';
		const subjectTerm = (typeof raw.subjectTerm === 'string' && raw.subjectTerm.trim() && !/[<>]/.test(raw.subjectTerm))
			? raw.subjectTerm.trim()
			: 'website';
		const language = (typeof raw.language === 'string' && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(raw.language.trim()))
			? raw.language.trim()
			: 'en-GB';

		const defaultSections = {
			howAccessible: true,
			alternativeFormats: true,
			enforcement: isUkPsbar || preset === 'eu-wad',
			disproportionateBurden: isUkPsbar || preset === 'eu-wad',
			outOfScope: isUkPsbar || preset === 'eu-wad',
			improvements: true,
			preparation: true,
			changelog: true,
		};
		const secIn = isObject(raw.sections) ? raw.sections : {};
		const sections = {};
		Object.keys(defaultSections).forEach(key => {
			if (isUkPsbar) {
				sections[key] = defaultSections[key];
			} else {
				sections[key] = typeof secIn[key] === 'boolean' ? secIn[key] : defaultSections[key];
			}
		});

		const chIn = isObject(raw.contactChannels) ? raw.contactChannels : {};
		const contactChannels = {
			email: chIn.email !== false,
			phone: chIn.phone !== false,
			other: chIn.other !== false,
		};

		const enfIn = isObject(raw.enforcement) ? raw.enforcement : {};
		let enforcement = null;
		if (preset === 'uk-psbar-gb') {
			enforcement = { kind: 'uk-gb' };
		} else if (preset === 'uk-psbar-ni') {
			enforcement = { kind: 'uk-ni' };
		} else if (sections.enforcement) {
			const rawBodyName = typeof enfIn.bodyName === 'string' ? enfIn.bodyName.trim() : '';
			enforcement = {
				kind: 'custom',
				bodyName: rawBodyName || (preset === 'eu-wad' ? '[name of national enforcement body]' : ''),
				linkLabel: typeof enfIn.linkLabel === 'string' ? enfIn.linkLabel.trim() : '',
				linkUrl: typeof enfIn.linkUrl === 'string' && /^https?:\/\/\S+$/.test(enfIn.linkUrl.trim()) ? enfIn.linkUrl.trim() : '',
				customText: typeof enfIn.customText === 'string' ? enfIn.customText.trim() : '',
			};
		}

		// Statutory GOV.UK required wording and headings stay locked on uk-psbar-* presets.
		const headings = isUkPsbar || !isObject(raw.headings) ? {} : raw.headings;
		const wording = isUkPsbar || !isObject(raw.wording) ? {} : raw.wording;

		// These choices lay out the auditor's own claims, so every preset
		// takes them, the ones with locked statutory wording included.
		const added = isObject(raw.contentPeopleAdd) ? raw.contentPeopleAdd : {};
		const none = isObject(raw.whenNone) ? raw.whenNone : {};
		const contentPeopleAdd = {
			show: added.show !== false,
			after: PEOPLE_CONTENT_PLACES.includes(added.after) ? added.after : 'nonCompliance',
			wording: isObject(added.wording) ? added.wording : {},
		};
		const whenNone = {
			disproportionateBurden: none.disproportionateBurden === 'omit' ? 'omit' : 'say',
			outOfScope: none.outOfScope === 'omit' ? 'omit' : 'say',
		};

		return {
			preset,
			isUkPsbar,
			subjectTerm,
			language,
			sections,
			contactChannels,
			enforcement,
			headings,
			wording,
			criterionForm: raw.criterionForm === 'short' ? 'short' : 'named',
			contentPeopleAdd,
			whenNone,
		};
	}

	function countStatementPlaceholders(text) {
		const matches = String(text || '').match(/\[[^\[\]\n]{2,180}\]/g) || [];
		return matches.length;
	}

	// One escaping rule for everything the Workbench renders, including the
	// published statement: the shared helper also escapes the apostrophe.
	const escapeHtml = WorkbenchUtils.escapeHtml;

	// The statement's sentences and its criterion links are written here once.
	// statement-document.js composes the Word statement from these same
	// builders, so the web page, the CMS fragment, the Workbench preview and
	// the Word file cannot word one sentence two ways.
	// report-kit/generate_statement.py restates them for Python, and
	// tests/python/smoke_js_statement_parity.py holds it to the Word output.
	function displayDate(value, placeholder) {
		return WorkbenchUtils.dateText(value) || placeholder;
	}

	function filled(value, placeholder) {
		const text = String(value || '').trim();
		return text || placeholder;
	}

	// The criterion link convention belongs to the report, so it is read from
	// the shared report-content contract rather than restated here. index.html
	// loads that module before this one; the lookup still happens when a
	// statement is built, so a statement always uses the contract as it stands
	// at build time.
	function wcagContract() {
		const contract = typeof reportContentContract === 'function' ? reportContentContract() : null;
		if (!contract) throw new Error('statement-html.js needs report-content-contract.js loaded first');
		return contract.automated.wcag;
	}

	// A criterion linked to its own section of the guidelines, written "WCAG
	// 2.2 1.1.1 Non-text Content", or in the report's own form, "1.1.1 –
	// Non-text Content", where the organisation chooses the short one. Text and
	// anchor come from the shared Workbench utilities.
	function wcagCriterionLink(entry, form) {
		const criterion = {
			wcag: String(entry.criterion || '').trim(),
			wcagText: String(entry.name || '').trim(),
		};
		const display = WorkbenchUtils.wcagDisplayText(criterion);
		return {
			display: form === 'short' ? display : `WCAG 2.2 ${display.replace(' – ', ' ')}`,
			url: WorkbenchUtils.wcagUrlForCriterion(criterion, wcagContract()),
		};
	}

	// One paragraph for each block of text separated by a blank line.
	function paragraphsOf(body) {
		return String(body || '').split(/\n\s*\n/)
			.map(paragraph => paragraph.trim())
			.filter(Boolean);
	}

	// One list item for each line that holds text, whichever line ending the
	// text was typed or pasted with.
	function linesOf(body) {
		return String(body || '').split(/\r\n|\r|\n/)
			.map(line => line.trim())
			.filter(Boolean);
	}

	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const asList = value => (Array.isArray(value) ? value : []);
	const asText = value => (value == null ? '' : String(value));

	const WCAG_NAME = 'Web Content Accessibility Guidelines version 2.2';
	const REASONS = Object.freeze({
		'non-compliances': 'non-compliances',
		exemptions: 'exemptions',
		both: 'non-compliances and exemptions',
	});

	// Plain text; the web page links the guidelines' name inside it.
	function complianceSentence(status, reasonKind, subjectTerm) {
		const reason = REASONS[reasonKind] || REASONS['non-compliances'];
		const subject = (typeof subjectTerm === 'string' && subjectTerm.trim()) ? subjectTerm.trim() : 'website';
		if (status === 'fully') return `This ${subject} is fully compliant with the ${WCAG_NAME} AA standard.`;
		if (status === 'not') return `This ${subject} is not compliant with the ${WCAG_NAME} AA standard. The ${reason} are listed below.`;
		return `This ${subject} is partially compliant with the ${WCAG_NAME} AA standard, due to the ${reason} listed below.`;
	}

	// One changelog entry's sentences: a dated entry in plain language
	// recording what the annual re-test fixed and found.
	function changelogEntrySentences(entry) {
		const record = isObject(entry) ? entry : {};
		const fixed = asList(record.fixed);
		const newly = asList(record.newlyFailing);
		const still = Math.trunc(Number(record.stillFailing) || 0);
		const notRetested = asList(record.notRetested);
		const names = items => items.map(item => asText(isObject(item) ? item.name || item.criterion : '')).join('; ');
		const incomplete = record.incompleteRetest === true;
		const sentences = [incomplete ? 'Some results from the previous audit still need to be checked.'
			: 'The website was re-tested against the WCAG 2.2 AA standard and this statement was reviewed.'];
		if (fixed.length) sentences.push(`Issues fixed since the previous statement: ${names(fixed)}.`);
		else sentences.push(incomplete || notRetested.length ? 'No issues listed in the previous statement have been confirmed as fixed.' : 'No issues listed in the previous statement have been fixed.');
		sentences.push(newly.length ? `New issues found: ${names(newly)}.` : incomplete ? 'No new issues have been recorded.' : 'No new issues were found.');
		if (still > 0) sentences.push(`${still} issue${still === 1 ? '' : 's'} from the previous statement ${still === 1 ? 'remains' : 'remain'}.`);
		else if (!incomplete && !notRetested.length) sentences.push('No issues from the previous statement remain.');
		if (notRetested.length) sentences.push(`Issues from the previous statement that have not been re-tested: ${names(notRetested)}.`);
		return sentences;
	}

	const ISSUE_PLACEHOLDER = '[Describe the issue.]';

	/* The statement's issues: one per distinct problem description, its
	   planned-fix sentences after it and its criteria beneath it. An issue
	   whose criteria have all been unticked keeps its description alone. An
	   export from before the issues were stamped carries only the failing
	   criteria, and is regrouped here. */
	function statementIssues(derived) {
		const source = isObject(derived) ? derived : {};
		if (!Array.isArray(source.issues)) return nonComplianceGroups(asList(source.failingCriteria));
		return source.issues.filter(isObject).map(issue => {
			const description = issue.placeholder ? '[Describe the issue.]' : asText(issue.description);
			const sentences = asList(issue.planSentences).map(asText).filter(sentence => sentence.trim());
			if (issue.carriedFailure) sentences.unshift(`${WorkbenchUtils.NOT_CHECKED_AGAIN}.`);
			return { description: [description].concat(sentences).join(' '), criteria: asList(issue.criteria).filter(isObject) };
		});
	}

	function nonComplianceGroups(failing) {
		const groups = [];
		const byDescription = new Map();
		failing.filter(isObject).forEach(entry => {
			const evidence = asList(entry.manual).filter(isObject).map(item => item.reportText).filter(Boolean)
				.concat(asList(entry.automated));
			if (!evidence.length) {
				groups.push({ description: '[Describe the issue.]', criteria: [entry] });
				return;
			}
			evidence.forEach(description => {
				let group = byDescription.get(description);
				if (!group) {
					group = { description, criteria: [] };
					byDescription.set(description, group);
					groups.push(group);
				}
				if (!group.criteria.includes(entry)) group.criteria.push(entry);
			});
		});
		return groups;
	}

	function complianceSentenceHTML(status, reasonKind, subjectTerm) {
		return escapeHtml(complianceSentence(status, reasonKind, subjectTerm))
			.replace(WCAG_NAME, `<a href="${WCAG_URL}">${WCAG_NAME}</a>`);
	}

	// ---- Non-accessible content ----
	// The section every output prints, as plain blocks: { type: 'heading',
	// level, text }, { type: 'paragraph', text } and { type: 'list', items:
	// [{ text, criteria: [{ display, url }] }] }. A bracketed placeholder is
	// named in `placeholders`, so Markdown can leave its brackets alone.
	const NO_ISSUES = '[List each accessibility problem, and the WCAG success criterion it fails.]';
	const BURDEN_PLACEHOLDER = '[State any disproportionate-burden claims and their assessment, or state that none are claimed.]';
	const BURDEN_PROBLEMS_PLACEHOLDER = '[Name the problems you are claiming for.]';
	const BURDEN_WHY_PLACEHOLDER = '[Say why fixing them would be a disproportionate burden.]';
	const BURDEN_NONE = 'We are not currently claiming that any accessibility problems would be a disproportionate burden to fix.';
	const SCOPE_PLACEHOLDER = '[List content that is out of scope, such as PDFs or other documents published before 23 September 2018 that are not essential to providing your services.]';
	const SCOPE_NONE = 'At this time, we believe no content is outside the scope of the accessibility regulations.';

	const paragraphBlock = (text, placeholders = []) => ({ type: 'paragraph', text, placeholders });

	// The auditor's Yes or No to a claim. Text written before the question
	// existed is a claim, so it reads as yes.
	function claimAnswer(statement, answerKey, textKey) {
		const record = isObject(statement) ? statement : {};
		if (record[answerKey] === 'yes' || record[answerKey] === 'no') return record[answerKey];
		return asText(record[textKey]).trim() ? 'yes' : '';
	}

	// The problems a burden claim names, matched on the key the issue has now
	// or any it was merged from.
	function burdenIssues(statement, derived) {
		const ticked = isObject(statement.burdenProblems) ? statement.burdenProblems : {};
		return asList(isObject(derived) ? derived.issues : null).filter(isObject)
			.filter(issue => [issue.key].concat(asList(issue.sourceKeys)).some(key => key && ticked[key] === true));
	}

	function burdenBlocks(statement, derived) {
		const why = asText(statement.disproportionateBurden).trim();
		if (statement.burdenClaimed !== 'yes') return [paragraphBlock(why || BURDEN_PLACEHOLDER, why ? [] : [BURDEN_PLACEHOLDER])];
		const problems = burdenIssues(statement, derived).map(issue => (issue.placeholder ? ISSUE_PLACEHOLDER : asText(issue.description)));
		const review = asText(statement.burdenReview).trim();
		return [
			paragraphBlock('We are claiming that fixing these problems would be a disproportionate burden:'),
			{ type: 'list', items: (problems.length ? problems : [BURDEN_PROBLEMS_PLACEHOLDER]).map(text => ({
				text, criteria: [], placeholders: [BURDEN_PROBLEMS_PLACEHOLDER, ISSUE_PLACEHOLDER],
			})) },
			...(why ? paragraphsOf(why).map(text => paragraphBlock(text)) : [paragraphBlock(BURDEN_WHY_PLACEHOLDER, [BURDEN_WHY_PLACEHOLDER])]),
			...(review ? [paragraphBlock(`When we will look at this again: ${/[.!?]$/.test(review) ? review : `${review}.`}`)] : []),
		];
	}

	// A line written as a sentence, set as one item of a list its lead-in
	// starts. An opening capital that belongs to an abbreviation stays.
	function listItemText(line) {
		const text = asText(line).trim().replace(/\.$/, '');
		return /^[A-Z][^A-Z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
	}

	// The content people can add, printed after the part of the statement the
	// organisation chose. Only the kinds the audit logged are ever listed.
	function peopleContentBlocks(tpl, derived, siteName, place) {
		const layout = tpl.contentPeopleAdd;
		if (!layout.show || layout.after !== place) return [];
		const items = asList(isObject(derived) ? derived.contentPeopleAdd : null).filter(isObject).map(entry => {
			const own = layout.wording[entry.kind];
			return {
				text: listItemText(typeof own === 'string' ? own : entry.line),
				criteria: asList(entry.criteria).filter(isObject).map(criterion => wcagCriterionLink(criterion, tpl.criterionForm)),
			};
		}).filter(item => item.text);
		if (!items.length) return [];
		return [
			paragraphBlock(`People can also add their own content to ${siteName}, so:`, [`[${tpl.subjectTerm} name]`]),
			{ type: 'list', items },
		];
	}

	function nonAccessibleBlocks(statement, derived, tpl, siteName) {
		const heading = (level, key, fallback) => {
			const own = tpl.headings[key];
			return { type: 'heading', level, text: typeof own === 'string' && own.trim() ? own.trim() : fallback };
		};
		const added = place => peopleContentBlocks(tpl, derived, siteName, place);
		const issues = statementIssues(derived).map(issue => ({
			text: issue.description,
			criteria: issue.criteria.map(entry => wcagCriterionLink(entry, tpl.criterionForm)),
			placeholders: [ISSUE_PLACEHOLDER],
		}));
		const blocks = [
			heading(2, 'nonAccessible', 'Non-accessible content'),
			paragraphBlock('The content listed below is non-accessible for the following reasons.'),
			...added('nonAccessible'),
			heading(3, 'nonCompliance', tpl.isUkPsbar ? 'Non-compliance with the accessibility regulations' : 'Non-compliance with the accessibility standard'),
			issues.length ? { type: 'list', items: issues } : paragraphBlock(NO_ISSUES, [NO_ISSUES]),
			...added('nonCompliance'),
		];
		if (tpl.sections.disproportionateBurden) {
			const none = claimAnswer(statement, 'burdenClaimed', 'disproportionateBurden') === 'no';
			if (!none || tpl.whenNone.disproportionateBurden !== 'omit') {
				blocks.push(heading(3, 'disproportionateBurden', 'Disproportionate burden'),
					...(none ? [paragraphBlock(BURDEN_NONE)] : burdenBlocks(statement, derived)));
			}
		}
		blocks.push(...added('disproportionateBurden'));
		if (tpl.sections.outOfScope) {
			// The auditor's own note about users' content prints under this
			// heading, so the heading stays for as long as there is one.
			const note = paragraphsOf(statement.userContent);
			const none = claimAnswer(statement, 'outOfScopeClaimed', 'outOfScope') === 'no';
			if (!none || note.length || tpl.whenNone.outOfScope !== 'omit') {
				blocks.push(heading(3, 'outOfScope', 'Content that’s not within the scope of the accessibility regulations'));
				const claim = asText(statement.outOfScope).trim();
				const claimed = statement.outOfScopeClaimed === 'yes';
				if (none) {
					if (tpl.whenNone.outOfScope !== 'omit') blocks.push(paragraphBlock(SCOPE_NONE));
				} else if (claim) {
					blocks.push(...(claimed ? paragraphsOf(claim) : [claim]).map(text => paragraphBlock(text)));
				} else if (claimed || !note.length) {
					blocks.push(paragraphBlock(SCOPE_PLACEHOLDER, [SCOPE_PLACEHOLDER]));
				}
				blocks.push(...note.map(text => paragraphBlock(text)));
			}
		}
		blocks.push(...added('outOfScope'));
		return blocks;
	}

	function blocksHTML(blocks, usedIds) {
		const linkHTML = link => `<li><a href="${escapeHtml(link.url)}">${escapeHtml(link.display)}</a></li>`;
		return blocks.map(block => {
			if (block.type === 'heading') return block.level === 2 ? sectionHeadingHTML(block.text, usedIds) : `<h3>${escapeHtml(block.text)}</h3>`;
			if (block.type === 'paragraph') return `<p>${escapeHtml(block.text)}</p>`;
			return `<ul>\n${block.items.map(item => (item.criteria.length
				? `<li>${escapeHtml(item.text)}\n<ul>\n${item.criteria.map(linkHTML).join('\n')}\n</ul>\n</li>`
				: `<li>${escapeHtml(item.text)}</li>`)).join('\n')}\n</ul>`;
		});
	}

	// ---- Adapted sections ----
	// An organisation may publish more than the model's own sections:
	// standing links and whole custom sections. They are supplied by the caller (the Workbench reads them
	// from the effective profile), never derived from the audit, and they
	// render after the model's sections and before the changelog. The block
	// is bracketed by HTML comments so a reviewer of the published source can
	// see where the model statement ends and the organisation's additions
	// begin; nothing visible marks it.
	const ADAPTATION_OPEN = '<!-- Sections beyond the model accessibility statement -->';
	const ADAPTATION_CLOSE = '<!-- End of sections beyond the model accessibility statement -->';
	const STANDARD_LINKS_HEADING = 'Further accessibility information';

	function paragraphsHTML(body) {
		return paragraphsOf(body)
			.map(paragraph => `<p>${escapeHtml(paragraph)}</p>`)
			.join('\n');
	}

	// The id a section heading carries, so a link can name the section
	// (…/accessibility#enforcement-procedure). Lower-case words joined by
	// hyphens with accents and apostrophes dropped, the form GOV.UK gives
	// the headings of its own statements. A heading with no Latin letter
	// or digit takes "section". `used` holds the ids already given in this
	// statement: an id must be unique in its page, so a repeat gains -2,
	// -3 and so on.
	function headingId(text, used) {
		const base = String(text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
			.replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
		let id = base;
		for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
		used.add(id);
		return id;
	}

	function sectionHeadingHTML(text, used) {
		return `<h2 id="${headingId(text, used)}">${escapeHtml(text)}</h2>`;
	}

	function readAdaptation(options, derived) {
		const input = options && typeof options === 'object' ? options : {};
		const fallback = isObject(derived) ? derived : {};
		const rawLinks = Array.isArray(input.standardLinks) ? input.standardLinks : (Array.isArray(fallback.standardLinks) ? fallback.standardLinks : []);
		const rawSections = Array.isArray(input.customSections) ? input.customSections : (Array.isArray(fallback.customSections) ? fallback.customSections : []);
		const links = rawLinks
			.filter(entry => entry && typeof entry === 'object')
			.map(entry => ({ label: String(entry.label || '').trim(), url: String(entry.url || '').trim() }))
			.filter(entry => entry.label && /^https?:\/\/\S+$/.test(entry.url));
		const sections = rawSections
			.filter(entry => entry && typeof entry === 'object')
			.map(entry => ({ heading: String(entry.heading || '').trim(), body: String(entry.body || '').trim() }))
			.filter(entry => entry.heading && entry.body);
		return { links, sections, any: !!(links.length || sections.length) };
	}

	function adaptationHTML(adaptation, usedIds, linksHeading) {
		if (!adaptation.any) return [];
		const parts = [ADAPTATION_OPEN];
		adaptation.sections.forEach(section => {
			parts.push(sectionHeadingHTML(section.heading, usedIds));
			parts.push(paragraphsHTML(section.body));
		});
		if (adaptation.links.length) {
			parts.push(sectionHeadingHTML(linksHeading || STANDARD_LINKS_HEADING, usedIds));
			parts.push(`<ul>\n${adaptation.links
				.map(link => `<li><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></li>`)
				.join('\n')}\n</ul>`);
		}
		parts.push(ADAPTATION_CLOSE);
		return parts;
	}

	function buildStatementBody(auditData, options) {
		const audit = auditData && typeof auditData === 'object' ? auditData : {};
		const statement = audit.statement && typeof audit.statement === 'object' ? audit.statement : {};
		const opts = isObject(options) ? options : {};
		const questionSet = opts.questionSet;
		const derived = FettleStatementData.deriveStatementData(audit, questionSet, opts.reportDates);
		const stamped = isObject(audit.statementData) ? audit.statementData : {};
		const tpl = resolveStatementTemplate(statement, Object.assign({}, opts, !opts.statementTemplate && isObject(stamped.statementTemplate) ? { statementTemplate: stamped.statementTemplate } : {}));
		const sub = tpl.subjectTerm;
		const H = (key, fallback) => (typeof tpl.headings[key] === 'string' && tpl.headings[key].trim() ? tpl.headings[key].trim() : fallback);

		// Statement fields only: Project details values reach the statement
		// text through the auditor's explicit insert, never at generation.
		const siteName = filled(statement.siteName, `[${sub} name]`);
		const organisationName = String(statement.organisationName || '').trim();
		const scope = filled(statement.scope, `[scope of statement, for example, ${sub} or domain to which the statement applies]`);
		const status = FettleStatementData.publishableComplianceStatus(statement.complianceStatus, FettleStatementData.fullyCompliantBlockers(derived));
		const email = String(statement.email || '').trim();
		const phone = String(statement.phone || '').trim();
		const otherContact = String(statement.otherContact || '').trim();
		const contactLines = [];
		if (tpl.contactChannels.email) contactLines.push(email ? `email ${escapeHtml(email)}` : 'email [email address]');
		if (tpl.contactChannels.phone) contactLines.push(phone ? `call ${escapeHtml(phone)}` : 'call [phone number]');
		if (tpl.contactChannels.other && otherContact) contactLines.push(escapeHtml(otherContact));

		const sections = [];
		const usedIds = new Set();
		// A fully compliant statement lists nothing as non-accessible, so the
		// content people add stays out of it wherever the outline puts it.
		const placePeopleContent = place => {
			if (status !== 'fully') sections.push(...blocksHTML(peopleContentBlocks(tpl, derived, siteName, place), usedIds));
		};
		if (!opts.omitH1) sections.push(`<h1>Accessibility statement for ${escapeHtml(siteName)}</h1>`);
		sections.push(`<p>This accessibility statement applies to ${escapeHtml(scope)}.</p>`);
		if (tpl.wording.introRunBy) {
			sections.push(`<p>${escapeHtml(tpl.wording.introRunBy)}</p>`);
		} else {
			sections.push(`<p>This ${escapeHtml(sub)} is run by ${escapeHtml(organisationName || '[name of organisation]')}.</p>`);
		}

		// One list item per line the auditor wrote. A fully compliant
		// statement with nothing written has no known problems to list, so it
		// leaves the section out.
		const knownProblems = linesOf(statement.howAccessible);
		if (tpl.sections.howAccessible && (knownProblems.length || status !== 'fully')) {
			const items = knownProblems.length ? knownProblems : [`[Describe each thing people cannot do on the ${sub}, based on the audit.]`];
			sections.push(sectionHeadingHTML(H('howAccessible', `How accessible this ${sub} is`), usedIds));
			sections.push(`<p>We know some parts of this ${escapeHtml(sub)} are not fully accessible:</p>`);
			sections.push(`<ul>\n${items.map(item => `<li>${escapeHtml(item)}</li>`).join('\n')}\n</ul>`);
		}

		sections.push(sectionHeadingHTML(H('feedback', 'Feedback and contact information'), usedIds));
		sections.push(`<p>If you find any problems not listed on this page or think we’re not meeting accessibility requirements, contact: ${escapeHtml(filled(statement.feedbackContact, '[provide both details of how to report these issues to your organisation, and contact details for the unit or person responsible for dealing with these reports]'))}.</p>`);
		if (tpl.sections.alternativeFormats && contactLines.length) {
			sections.push(`<p>${escapeHtml(tpl.wording.alternativeFormatsIntro || `If you need information on this ${sub} in a different format like accessible PDF, large print, easy read, audio recording or braille:`)}</p>`);
			sections.push(`<ul>\n${contactLines.map(line => `<li>${line}</li>`).join('\n')}\n</ul>`);
		}
		if (tpl.wording.responseTime) {
			sections.push(`<p>${escapeHtml(tpl.wording.responseTime)}</p>`);
		} else {
			sections.push(`<p>We’ll consider your request and get back to you in ${escapeHtml(filled(statement.responseDays, '[number]'))} days.</p>`);
		}

		if (tpl.sections.enforcement && tpl.enforcement) {
			sections.push(sectionHeadingHTML(H('enforcement', 'Enforcement procedure'), usedIds));
			if (tpl.enforcement.kind === 'uk-gb') {
				sections.push(`<p>The Equality and Human Rights Commission (EHRC) is responsible for enforcing the ${REGULATIONS} (the ‘accessibility regulations’). If you’re not happy with how we respond to your complaint, <a href="${EASS_URL}" rel="external">contact the Equality Advisory and Support Service (EASS)</a>.</p>`);
			} else if (tpl.enforcement.kind === 'uk-ni') {
				sections.push(`<p>The Equality Commission for Northern Ireland (ECNI) is responsible for enforcing the ${REGULATIONS} (the ‘accessibility regulations’) in Northern Ireland. If you’re not happy with how we respond to your complaint, <a href="${ECNI_URL}" rel="external">contact the Equality Commission for Northern Ireland</a>.</p>`);
			} else if (tpl.enforcement.customText) {
				sections.push(`<p>${escapeHtml(tpl.enforcement.customText)}</p>`);
			} else {
				const bodyFallback = tpl.preset === 'eu-wad' ? '[name of national enforcement body]' : '[name of enforcement body]';
				const linkPart = tpl.enforcement.linkUrl
					? ` <a href="${escapeHtml(tpl.enforcement.linkUrl)}" rel="external">${escapeHtml(tpl.enforcement.linkLabel || tpl.enforcement.bodyName || tpl.enforcement.linkUrl)}</a>.`
					: '.';
				sections.push(`<p>If you are not satisfied with our response, you can escalate your complaint to ${escapeHtml(tpl.enforcement.bodyName || bodyFallback)}${linkPart}</p>`);
			}
		}

		sections.push(sectionHeadingHTML(H('technical', `Technical information about this ${sub}’s accessibility`), usedIds));
		if (tpl.wording.commitment) {
			sections.push(`<p>${escapeHtml(tpl.wording.commitment)}</p>`);
		} else if (tpl.isUkPsbar) {
			sections.push(`<p>${escapeHtml(organisationName || '[Name of organisation]')} is committed to making its ${escapeHtml(sub)} accessible, in accordance with the ${REGULATIONS}.</p>`);
		} else if (tpl.preset === 'eu-wad') {
			sections.push(`<p>${escapeHtml(organisationName || '[Name of organisation]')} is committed to making its ${escapeHtml(sub)} accessible, in accordance with ${EU_DIRECTIVE} and EN 301 549.</p>`);
		} else if (tpl.preset === 'us-ada') {
			sections.push(`<p>${escapeHtml(organisationName || '[Name of organisation]')} is committed to ensuring digital accessibility for people with disabilities in line with WCAG 2.2 Level AA, the Americans with Disabilities Act (ADA) and Section 508.</p>`);
		} else {
			sections.push(`<p>${escapeHtml(organisationName || '[Name of organisation]')} is committed to making this ${escapeHtml(sub)} accessible to everyone.</p>`);
		}

		sections.push(`<h3>${escapeHtml(H('compliance', 'Compliance status'))}</h3>`);
		sections.push(`<p>The ${escapeHtml(sub)} has been tested against the Web Content Accessibility Guidelines (WCAG) 2.2 AA standard.</p>`);
		sections.push(`<p>${complianceSentenceHTML(status, statement.reasonKind, sub)}</p>`);

		if (status !== 'fully') {
			sections.push(...blocksHTML(nonAccessibleBlocks(statement, derived, tpl, siteName), usedIds));
		}

		if (tpl.sections.improvements) {
			sections.push(sectionHeadingHTML(H('improvements', 'What we’re doing to improve accessibility'), usedIds));
			sections.push(`<p>${escapeHtml(filled(statement.improvements, '[Describe how and when you plan to improve accessibility, or link to your roadmap.]'))}</p>`);
			paragraphsOf(statement.assurance).forEach(paragraph => sections.push(`<p>${escapeHtml(paragraph)}</p>`));
		}
		placePeopleContent('improvements');

		if (tpl.sections.preparation) {
			sections.push(sectionHeadingHTML(H('preparation', 'Preparation of this accessibility statement'), usedIds));
			sections.push(`<p>This statement was prepared on ${displayDate(statement.preparedDate, '[date when it was first published]')}. It was last reviewed on ${displayDate(statement.reviewedDate, '[date when it was last reviewed]')}.</p>`);
			sections.push(`<p>This ${escapeHtml(sub)} was last tested on ${displayDate(statement.lastTestedDate, '[date]')} against the WCAG 2.2 AA standard.</p>`);
			sections.push(`<p>The test was carried out by ${escapeHtml(filled(statement.testedBy, '[add name of organisation that carried out test, or indicate that you did your own testing]'))}.</p>`);
			// How the website was tested follows who tested it, inside this section.
			paragraphsOf(statement.methodology).forEach(paragraph => sections.push(`<p>${escapeHtml(paragraph)}</p>`));
		}
		placePeopleContent('preparation');

		adaptationHTML(readAdaptation(opts, stamped), usedIds, H('standardLinks', STANDARD_LINKS_HEADING)).forEach(part => sections.push(part));

		const changelog = derived.changelog || [];
		if (tpl.sections.changelog && changelog.length) {
			sections.push(sectionHeadingHTML(H('changelog', 'Changes to this statement'), usedIds));
			changelog.slice().reverse().forEach(entry => {
				sections.push(`<h3>${escapeHtml(displayDate(entry.date, '[date of this review]'))}</h3>`);
				changelogEntrySentences(entry).forEach(sentence => sections.push(`<p>${escapeHtml(sentence)}</p>`));
			});
		}

		return sections.join('\n');
	}

	function escapeMarkdown(text) {
		return String(text == null ? '' : text).replace(/([\\[\]<>*_])/g, '\\$1');
	}

	function filledMarkdown(value, placeholder) {
		const text = String(value || '').trim();
		return text ? escapeMarkdown(text) : placeholder;
	}

	function markdownLink(label, url, preserveLabel) {
		const text = preserveLabel ? String(label || '') : escapeMarkdown(label);
		const href = String(url || '').replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');
		return `[${text}](${href})`;
	}

	function complianceSentenceMarkdown(status, reasonKind, subjectTerm) {
		return escapeMarkdown(complianceSentence(status, reasonKind, subjectTerm))
			.replace(WCAG_NAME, `[${WCAG_NAME}](${WCAG_URL})`);
	}

	// Escapes a block's text but leaves the named placeholders as they stand,
	// so a reader of the Markdown can still find them.
	function placeholderMarkdown(text, placeholders) {
		const line = asText(text).replace(/\r?\n+/g, ' ');
		const held = asList(placeholders).find(placeholder => line.includes(placeholder));
		if (!held) return escapeMarkdown(line);
		const at = line.indexOf(held);
		return `${escapeMarkdown(line.slice(0, at))}${held}${escapeMarkdown(line.slice(at + held.length))}`;
	}

	function blocksMarkdown(blocks) {
		return blocks.map(block => {
			if (block.type === 'heading') return `${'#'.repeat(block.level)} ${escapeMarkdown(block.text)}`;
			if (block.type === 'paragraph') {
				return block.placeholders.length ? placeholderMarkdown(block.text, block.placeholders) : escapeMarkdown(block.text);
			}
			return block.items.map(item => [
				`- ${placeholderMarkdown(item.text, item.placeholders)}`,
				...item.criteria.map(link => `  - ${markdownLink(link.display, link.url)}`),
			].join('\n')).join('\n');
		});
	}

	function buildStatementMarkdown(auditData, options) {
		const audit = auditData && typeof auditData === 'object' ? auditData : {};
		const statement = audit.statement && typeof audit.statement === 'object' ? audit.statement : {};
		const opts = isObject(options) ? options : {};
		const questionSet = opts.questionSet;
		const derived = FettleStatementData.deriveStatementData(audit, questionSet, opts.reportDates);
		const stamped = isObject(audit.statementData) ? audit.statementData : {};
		const tpl = resolveStatementTemplate(statement, Object.assign({}, opts, !opts.statementTemplate && isObject(stamped.statementTemplate) ? { statementTemplate: stamped.statementTemplate } : {}));
		const sub = tpl.subjectTerm;
		const subMd = escapeMarkdown(sub);
		const H = (key, fallback) => (typeof tpl.headings[key] === 'string' && tpl.headings[key].trim() ? escapeMarkdown(tpl.headings[key].trim()) : fallback);

		const siteNameMd = filledMarkdown(statement.siteName, `[${subMd} name]`);
		const organisationName = String(statement.organisationName || '').trim();
		const orgLowerMd = organisationName ? escapeMarkdown(organisationName) : '[name of organisation]';
		const orgCapMd = organisationName ? escapeMarkdown(organisationName) : '[Name of organisation]';
		const scopeMd = filledMarkdown(statement.scope, `[scope of statement, for example, ${subMd} or domain to which the statement applies]`);
		const status = FettleStatementData.publishableComplianceStatus(statement.complianceStatus, FettleStatementData.fullyCompliantBlockers(derived));
		const email = String(statement.email || '').trim();
		const phone = String(statement.phone || '').trim();
		const otherContact = String(statement.otherContact || '').trim();
		const contactLines = [];
		if (tpl.contactChannels.email) contactLines.push(email ? `email ${escapeMarkdown(email)}` : 'email [email address]');
		if (tpl.contactChannels.phone) contactLines.push(phone ? `call ${escapeMarkdown(phone)}` : 'call [phone number]');
		if (tpl.contactChannels.other && otherContact) contactLines.push(escapeMarkdown(otherContact));

		const blocks = [];
		const siteName = filled(statement.siteName, `[${sub} name]`);
		const placePeopleContent = place => {
			if (status !== 'fully') blocks.push(...blocksMarkdown(peopleContentBlocks(tpl, derived, siteName, place)));
		};
		if (!opts.omitH1) blocks.push(`# Accessibility statement for ${siteNameMd}`);
		blocks.push(`This accessibility statement applies to ${scopeMd}.`);
		if (tpl.wording.introRunBy) {
			blocks.push(escapeMarkdown(tpl.wording.introRunBy));
		} else {
			blocks.push(`This ${subMd} is run by ${orgLowerMd}.`);
		}

		const knownProblems = linesOf(statement.howAccessible);
		if (tpl.sections.howAccessible && (knownProblems.length || status !== 'fully')) {
			const items = knownProblems.length
				? knownProblems.map(item => `- ${escapeMarkdown(item)}`)
				: [`- [Describe each thing people cannot do on the ${subMd}, based on the audit.]`];
			blocks.push(`## ${H('howAccessible', `How accessible this ${subMd} is`)}`);
			blocks.push(`We know some parts of this ${subMd} are not fully accessible:`);
			blocks.push(items.join('\n'));
		}

		blocks.push(`## ${H('feedback', 'Feedback and contact information')}`);
		blocks.push(`If you find any problems not listed on this page or think we’re not meeting accessibility requirements, contact: ${filledMarkdown(statement.feedbackContact, '[provide both details of how to report these issues to your organisation, and contact details for the unit or person responsible for dealing with these reports]')}.`);
		if (tpl.sections.alternativeFormats && contactLines.length) {
			blocks.push(tpl.wording.alternativeFormatsIntro
				? escapeMarkdown(tpl.wording.alternativeFormatsIntro)
				: `If you need information on this ${subMd} in a different format like accessible PDF, large print, easy read, audio recording or braille:`);
			blocks.push(contactLines.map(line => `- ${line}`).join('\n'));
		}
		if (tpl.wording.responseTime) {
			blocks.push(escapeMarkdown(tpl.wording.responseTime));
		} else {
			blocks.push(`We’ll consider your request and get back to you in ${filledMarkdown(statement.responseDays, '[number]')} days.`);
		}

		if (tpl.sections.enforcement && tpl.enforcement) {
			blocks.push(`## ${H('enforcement', 'Enforcement procedure')}`);
			if (tpl.enforcement.kind === 'uk-gb') {
				blocks.push(`The Equality and Human Rights Commission (EHRC) is responsible for enforcing the ${REGULATIONS} (the ‘accessibility regulations’). If you’re not happy with how we respond to your complaint, ${markdownLink('contact the Equality Advisory and Support Service (EASS)', EASS_URL)}.`);
			} else if (tpl.enforcement.kind === 'uk-ni') {
				blocks.push(`The Equality Commission for Northern Ireland (ECNI) is responsible for enforcing the ${REGULATIONS} (the ‘accessibility regulations’) in Northern Ireland. If you’re not happy with how we respond to your complaint, ${markdownLink('contact the Equality Commission for Northern Ireland', ECNI_URL)}.`);
			} else if (tpl.enforcement.customText) {
				blocks.push(escapeMarkdown(tpl.enforcement.customText));
			} else {
				const bodyFallback = tpl.preset === 'eu-wad' ? '[name of national enforcement body]' : '[name of enforcement body]';
				const isEuPlaceholder = tpl.enforcement.bodyName === '[name of national enforcement body]';
				const bodyMd = tpl.enforcement.bodyName
					? (isEuPlaceholder ? tpl.enforcement.bodyName : escapeMarkdown(tpl.enforcement.bodyName))
					: bodyFallback;
				const linkLabel = tpl.enforcement.linkLabel || tpl.enforcement.bodyName || tpl.enforcement.linkUrl;
				const preserveLinkLabel = !tpl.enforcement.linkLabel && isEuPlaceholder;
				const linkPart = tpl.enforcement.linkUrl
					? ` ${markdownLink(linkLabel, tpl.enforcement.linkUrl, preserveLinkLabel)}.`
					: '.';
				blocks.push(`If you are not satisfied with our response, you can escalate your complaint to ${bodyMd}${linkPart}`);
			}
		}

		blocks.push(`## ${H('technical', `Technical information about this ${subMd}’s accessibility`)}`);
		if (tpl.wording.commitment) {
			blocks.push(escapeMarkdown(tpl.wording.commitment));
		} else if (tpl.isUkPsbar) {
			blocks.push(`${orgCapMd} is committed to making its ${subMd} accessible, in accordance with the ${REGULATIONS}.`);
		} else if (tpl.preset === 'eu-wad') {
			blocks.push(`${orgCapMd} is committed to making its ${subMd} accessible, in accordance with ${EU_DIRECTIVE} and EN 301 549.`);
		} else if (tpl.preset === 'us-ada') {
			blocks.push(`${orgCapMd} is committed to ensuring digital accessibility for people with disabilities in line with WCAG 2.2 Level AA, the Americans with Disabilities Act (ADA) and Section 508.`);
		} else {
			blocks.push(`${orgCapMd} is committed to making this ${subMd} accessible to everyone.`);
		}

		blocks.push(`### ${H('compliance', 'Compliance status')}`);
		blocks.push(`The ${subMd} has been tested against the Web Content Accessibility Guidelines (WCAG) 2.2 AA standard.`);
		blocks.push(complianceSentenceMarkdown(status, statement.reasonKind, sub));

		if (status !== 'fully') {
			blocks.push(...blocksMarkdown(nonAccessibleBlocks(statement, derived, tpl, siteName)));
		}

		if (tpl.sections.improvements) {
			blocks.push(`## ${H('improvements', 'What we’re doing to improve accessibility')}`);
			blocks.push(filledMarkdown(statement.improvements, '[Describe how and when you plan to improve accessibility, or link to your roadmap.]'));
			paragraphsOf(statement.assurance).forEach(paragraph => blocks.push(escapeMarkdown(paragraph)));
		}
		placePeopleContent('improvements');

		if (tpl.sections.preparation) {
			blocks.push(`## ${H('preparation', 'Preparation of this accessibility statement')}`);
			blocks.push(`This statement was prepared on ${displayDate(statement.preparedDate, '[date when it was first published]')}. It was last reviewed on ${displayDate(statement.reviewedDate, '[date when it was last reviewed]')}.`);
			blocks.push(`This ${subMd} was last tested on ${displayDate(statement.lastTestedDate, '[date]')} against the WCAG 2.2 AA standard.`);
			blocks.push(`The test was carried out by ${filledMarkdown(statement.testedBy, '[add name of organisation that carried out test, or indicate that you did your own testing]')}.`);
			paragraphsOf(statement.methodology).forEach(paragraph => blocks.push(escapeMarkdown(paragraph)));
		}
		placePeopleContent('preparation');

		const adaptation = readAdaptation(opts, stamped);
		if (adaptation.any) {
			adaptation.sections.forEach(section => {
				blocks.push(`## ${escapeMarkdown(section.heading)}`);
				paragraphsOf(section.body).forEach(paragraph => blocks.push(escapeMarkdown(paragraph)));
			});
			if (adaptation.links.length) {
				blocks.push(`## ${H('standardLinks', STANDARD_LINKS_HEADING)}`);
				blocks.push(adaptation.links.map(link => `- ${markdownLink(link.label, link.url)}`).join('\n'));
			}
		}

		const changelog = derived.changelog || [];
		if (tpl.sections.changelog && changelog.length) {
			blocks.push(`## ${H('changelog', 'Changes to this statement')}`);
			changelog.slice().reverse().forEach(entry => {
				blocks.push(`### ${displayDate(entry.date, '[date of this review]')}`);
				changelogEntrySentences(entry).forEach(sentence => blocks.push(escapeMarkdown(sentence)));
			});
		}

		return `${blocks.join('\n\n')}\n`;
	}

	function buildStatementPage(auditData, options) {
		const audit = auditData && typeof auditData === 'object' ? auditData : {};
		const statement = audit.statement && typeof audit.statement === 'object' ? audit.statement : {};
		const pd = audit.projectDetails && typeof audit.projectDetails === 'object' ? audit.projectDetails : {};
		const tpl = resolveStatementTemplate(statement, options);
		const siteName = filled(statement.siteName || pd['project-title'], `this ${tpl.subjectTerm}`);
		return `<!DOCTYPE html>
<html lang="${escapeHtml(tpl.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Accessibility statement for ${escapeHtml(siteName)}</title>
<style>
body { font-family: Arial, Helvetica, sans-serif; line-height: 1.5; max-width: 42em; margin: 2rem auto; padding: 0 1rem; color: #0b0c0c; background: #ffffff; }
h1 { font-size: 2rem; line-height: 1.2; }
h2 { font-size: 1.5rem; margin-top: 2rem; }
h3 { font-size: 1.2rem; margin-top: 1.5rem; }
a { color: #1d70b8; }
a:focus { outline: 3px solid #0b0c0c; outline-offset: 2px; background: #ffdd00; color: #0b0c0c; }
</style>
</head>
<body>
<main>
${buildStatementBody(audit, options)}
</main>
</body>
</html>
`;
	}

	return Object.freeze({
		buildStatementBody,
		claimAnswer,
		CLAIM_NONE: Object.freeze({ disproportionateBurden: BURDEN_NONE, outOfScope: SCOPE_NONE }),
		nonAccessibleBlocks,
		peopleContentBlocks,
		PEOPLE_CONTENT_PLACES,
		buildStatementMarkdown,
		buildStatementPage,
		changelogEntrySentences,
		complianceSentence,
		countStatementPlaceholders,
		displayDate,
		filled,
		linesOf,
		paragraphsOf,
		readAdaptation,
		resolveStatementTemplate,
		statementIssues,
		wcagCriterionLink,
		ADAPTATION_OPEN,
		ADAPTATION_CLOSE,
		STANDARD_LINKS_HEADING,
		STATEMENT_PRESETS,
		PRESET_IDS,
	});
}));
