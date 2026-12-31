/* Auditpad statement document: composes the Word accessibility statement from
   an audit export, as typed blocks the Word writer (report-docx-writer.js)
   renders onto a template.

   The composition is the one report-kit/generate_statement.py writes: the
   GOV.UK model statement for the Public Sector Bodies (Websites and Mobile
   Applications) (No. 2) Accessibility Regulations 2018, its required
   sentences reproduced exactly, the auditor's statement inputs filling the
   rest and anything unsupplied left as a [bracketed placeholder]. The
   statement is read from the export's `statement` object and its derived
   evidence from `statementData`, which the Workbench stamps at export;
   nothing is re-derived here, but a full compliance claim is refused when
   that data does not match the audit beside it. tests/python/smoke_js_statement_parity.py
   holds the two generators to the same content. The sentence builders and
   the criterion links are statement-html.js's, so the Word statement and
   the web page share one wording.

   Loads in the browser as a classic script (window.FettleStatementDocument)
   after statement-data.js and statement-html.js, and in Node through
   require. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./statement-data.js'), require('./statement-html.js'));
	} else {
		root.FettleStatementDocument = factory(root.FettleStatementData, root.FettleStatementHTML);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (statementData, wording) {
	'use strict';

	if (!statementData || typeof statementData.publishableComplianceStatus !== 'function') throw new Error('The statement data rules are unavailable.');
	if (!wording || typeof wording.complianceSentence !== 'function') throw new Error('The statement wording (statement-html.js) is unavailable.');

	const {
		changelogEntrySentences,
		complianceSentence,
		displayDate,
		filled,
		linesOf,
		nonAccessibleBlocks,
		paragraphsOf,
		peopleContentBlocks,
		readAdaptation,
		resolveStatementTemplate,
		STANDARD_LINKS_HEADING,
	} = wording;
	const EASS_URL = 'https://www.equalityadvisoryservice.com/';
	const ECNI_URL = 'https://www.equalityni.org/';
	const REGULATIONS = 'Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018';
	const EU_DIRECTIVE = 'Directive (EU) 2016/2102 on the accessibility of the websites and mobile applications of public sector bodies';

	// Messages the command line and the Workbench show, the same as the
	// Python generator's.
	const COPY = Object.freeze({
		noStatementData: 'This export has no statementData. Export the audit again from a current Auditpad Workbench, then re-run this command.',
		statementDataMismatch: 'This export says the site is fully compliant, but its statement data does not match the audit in the same file, so no statement was written. The file may have been edited or damaged. Export the audit again from Auditpad Workbench, then re-run this command.',
		exportMissing: 'Audit export not found: {path}',
		written: 'Wrote {path}',
		reviewPlaceholders: 'Review the bracketed placeholders before sharing the statement.',
	});

	const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
	const asObject = value => (isObject(value) ? value : {});
	const asList = value => (Array.isArray(value) ? value : []);
	const text = value => (value == null ? '' : String(value));

	/* Whether an export carries the derived statement data the statement is
	   built from. An undefined value is dropped by JSON.stringify, so it is
	   treated as absent too. */
	function hasStatementData(data) {
		return isObject(data) && data.statementData !== undefined && data.statementData !== null;
	}

	/* The file name stem the statement is saved under. */
	function filenameStem(data) {
		const audit = asObject(data);
		const pd = asObject(audit.projectDetails);
		const statement = asObject(audit.statement);
		const site = filled(statement.siteName || pd['project-title'], 'website');
		return `Accessibility statement ${site}`.replace(/[<>:"/\\|?*\u0000-\u001F]+/g, '').replace(/\s+/g, ' ').trim() || 'Accessibility statement';
	}

	/* Compose the statement. Returns { model } for the Word writer. Throws an
	   error with the code 'statement-data-mismatch' for a full compliance claim
	   whose statement data does not belong to the audit beside it. */
	function compose(data, options) {
		const audit = asObject(data);
		const statement = asObject(audit.statement);
		const derived = asObject(audit.statementData);
		if (statement.complianceStatus === 'fully' && !statementData.statementDataMatchesAudit(derived, audit)) {
			throw Object.assign(new Error(COPY.statementDataMismatch), { code: 'statement-data-mismatch' });
		}
		const pd = asObject(audit.projectDetails);
		const opts = asObject(options);
		const tpl = resolveStatementTemplate(statement, Object.assign({}, opts, !opts.statementTemplate && isObject(derived.statementTemplate) ? { statementTemplate: derived.statementTemplate } : {}));
		const sub = tpl.subjectTerm;
		const H = (key, fallback) => (typeof tpl.headings[key] === 'string' && tpl.headings[key].trim() ? tpl.headings[key].trim() : fallback);

		// Statement fields only: Project details values reach the statement
		// text through the auditor's explicit insert in the Workbench.
		const siteName = filled(statement.siteName, `[${sub} name]`);
		const organisationName = text(statement.organisationName).trim();
		const scope = filled(statement.scope, `[scope of statement, for example, ${sub} or domain to which the statement applies]`);
		// Document properties, not statement text: the file's title still
		// names the project when the statement's own website name is blank.
		const documentName = filled(statement.siteName || pd['project-title'], sub);
		const status = statementData.publishableComplianceStatus(statement.complianceStatus, statementData.fullyCompliantBlockers(derived));
		const email = text(statement.email).trim();
		const phone = text(statement.phone).trim();
		const otherContact = text(statement.otherContact).trim();

		const body = [];
		const heading = (level, value) => body.push({ type: 'heading', level, runs: [{ text: value }] });
		const paragraph = runs => body.push({ type: 'paragraph', runs: typeof runs === 'string' ? [{ text: runs }] : runs });
		const bullets = items => body.push({ type: 'list', ordered: false, items: items.map(item => (typeof item === 'string' ? { runs: [{ text: item }] } : item)) });

		// The parts statement-html.js composes for every output.
		const writeBlocks = blocks => blocks.forEach(block => {
			if (block.type === 'heading') heading(block.level, block.text);
			else if (block.type === 'paragraph') paragraph(block.text);
			else bullets(block.items.map(item => ({
				runs: [{ text: item.text }],
				...(item.criteria.length ? { children: { ordered: false, items: item.criteria.map(link => ({ runs: [{ text: link.display, href: link.url }] })) } } : {}),
			})));
		});
		const placePeopleContent = place => {
			if (status !== 'fully') writeBlocks(peopleContentBlocks(tpl, derived, siteName, place));
		};

		heading(1, `Accessibility statement for ${siteName}`);
		paragraph(`This accessibility statement applies to ${scope}.`);
		paragraph(tpl.wording.introRunBy || `This ${sub} is run by ${organisationName || '[name of organisation]'}.`);

		// A fully compliant statement with nothing written has no known
		// problems to list, so it leaves the section out.
		const knownProblems = linesOf(statement.howAccessible);
		if (tpl.sections.howAccessible && (knownProblems.length || status !== 'fully')) {
			heading(2, H('howAccessible', `How accessible this ${sub} is`));
			paragraph(`We know some parts of this ${sub} are not fully accessible:`);
			bullets(knownProblems.length ? knownProblems : [`[Describe each thing people cannot do on the ${sub}, based on the audit.]`]);
		}

		heading(2, H('feedback', 'Feedback and contact information'));
		paragraph('If you find any problems not listed on this page or think we’re not meeting accessibility requirements, contact: '
			+ `${filled(statement.feedbackContact, '[provide both details of how to report these issues to your organisation, and contact details for the unit or person responsible for dealing with these reports]')}.`);
		const contacts = [];
		if (tpl.contactChannels.email) contacts.push(`email ${email || '[email address]'}`);
		if (tpl.contactChannels.phone) contacts.push(`call ${phone || '[phone number]'}`);
		if (tpl.contactChannels.other && otherContact) contacts.push(otherContact);
		if (tpl.sections.alternativeFormats && contacts.length) {
			paragraph(tpl.wording.alternativeFormatsIntro || `If you need information on this ${sub} in a different format like accessible PDF, large print, easy read, audio recording or braille:`);
			bullets(contacts);
		}
		paragraph(tpl.wording.responseTime || `We’ll consider your request and get back to you in ${filled(statement.responseDays, '[number]')} days.`);

		if (tpl.sections.enforcement && tpl.enforcement) {
			heading(2, H('enforcement', 'Enforcement procedure'));
			if (tpl.enforcement.kind === 'uk-gb') {
				paragraph([
					{ text: `The Equality and Human Rights Commission (EHRC) is responsible for enforcing the ${REGULATIONS} (the ‘accessibility regulations’). If you’re not happy with how we respond to your complaint, ` },
					{ text: 'contact the Equality Advisory and Support Service (EASS)', href: EASS_URL },
					{ text: '.' },
				]);
			} else if (tpl.enforcement.kind === 'uk-ni') {
				paragraph([
					{ text: `The Equality Commission for Northern Ireland (ECNI) is responsible for enforcing the ${REGULATIONS} (the ‘accessibility regulations’) in Northern Ireland. If you’re not happy with how we respond to your complaint, ` },
					{ text: 'contact the Equality Commission for Northern Ireland', href: ECNI_URL },
					{ text: '.' },
				]);
			} else if (tpl.enforcement.customText) {
				paragraph(tpl.enforcement.customText);
			} else {
				const bodyFallback = tpl.preset === 'eu-wad' ? '[name of national enforcement body]' : '[name of enforcement body]';
				const runs = [{ text: `If you are not satisfied with our response, you can escalate your complaint to ${tpl.enforcement.bodyName || bodyFallback}` }];
				if (tpl.enforcement.linkUrl) {
					runs.push({ text: ' ' }, { text: tpl.enforcement.linkLabel || tpl.enforcement.bodyName || tpl.enforcement.linkUrl, href: tpl.enforcement.linkUrl });
				}
				runs.push({ text: '.' });
				paragraph(runs);
			}
		}

		heading(2, H('technical', `Technical information about this ${sub}’s accessibility`));
		if (tpl.wording.commitment) {
			paragraph(tpl.wording.commitment);
		} else if (tpl.isUkPsbar) {
			paragraph(`${organisationName || '[Name of organisation]'} is committed to making its ${sub} accessible, in accordance with the ${REGULATIONS}.`);
		} else if (tpl.preset === 'eu-wad') {
			paragraph(`${organisationName || '[Name of organisation]'} is committed to making its ${sub} accessible, in accordance with ${EU_DIRECTIVE} and EN 301 549.`);
		} else if (tpl.preset === 'us-ada') {
			paragraph(`${organisationName || '[Name of organisation]'} is committed to ensuring digital accessibility for people with disabilities in line with WCAG 2.2 Level AA, the Americans with Disabilities Act (ADA) and Section 508.`);
		} else {
			paragraph(`${organisationName || '[Name of organisation]'} is committed to making this ${sub} accessible to everyone.`);
		}

		heading(3, H('compliance', 'Compliance status'));
		paragraph(`The ${sub} has been tested against the Web Content Accessibility Guidelines (WCAG) 2.2 AA standard.`);
		paragraph(complianceSentence(status, statement.reasonKind, sub));

		if (status !== 'fully') {
			writeBlocks(nonAccessibleBlocks(statement, derived, tpl, siteName));
		}

		if (tpl.sections.improvements) {
			heading(2, H('improvements', 'What we’re doing to improve accessibility'));
			paragraph(filled(statement.improvements, '[Describe how and when you plan to improve accessibility, or link to your roadmap.]'));
			paragraphsOf(statement.assurance).forEach(part => paragraph(part));
		}
		placePeopleContent('improvements');

		if (tpl.sections.preparation) {
			heading(2, H('preparation', 'Preparation of this accessibility statement'));
			paragraph(`This statement was prepared on ${displayDate(statement.preparedDate, '[date when it was first published]')}. `
				+ `It was last reviewed on ${displayDate(statement.reviewedDate, '[date when it was last reviewed]')}.`);
			paragraph(`This ${sub} was last tested on ${displayDate(statement.lastTestedDate, '[date]')} against the WCAG 2.2 AA standard.`);
			paragraph(`The test was carried out by ${filled(statement.testedBy, '[add name of organisation that carried out test, or indicate that you did your own testing]')}.`);
			paragraphsOf(statement.methodology).forEach(part => paragraph(part));
		}
		placePeopleContent('preparation');

		const adaptation = readAdaptation(opts, derived);
		if (adaptation.any) {
			adaptation.sections.forEach(section => {
				heading(2, section.heading);
				paragraphsOf(section.body).forEach(part => paragraph(part));
			});
			if (adaptation.links.length) {
				heading(2, H('standardLinks', STANDARD_LINKS_HEADING));
				bullets(adaptation.links.map(link => ({ runs: [{ text: link.label, href: link.url }] })));
			}
		}

		const changelog = asList(derived.changelog).filter(isObject);
		if (tpl.sections.changelog && changelog.length) {
			heading(2, H('changelog', 'Changes to this statement'));
			changelog.slice().reverse().forEach(entry => {
				heading(3, displayDate(entry.date, '[date of this review]'));
				changelogEntrySentences(entry).forEach(sentence => paragraph(sentence));
			});
		}

		const title = `Accessibility statement for ${documentName}`;
		return {
			model: {
				body,
				fields: {},
				language: tpl.language,
				title,
				core: { title, author: organisationName, lastModifiedBy: organisationName, revision: 1 },
			},
			fileStem: filenameStem(audit),
		};
	}

	return Object.freeze({
		compose,
		hasStatementData,
		filenameStem,
		COPY,
	});
}));
