/* Auditpad template checker: decides whether an organisation's own Word
   template can take the report, and how the report fits it.

   check() reads a template through the Word writer (report-docx-writer.js)
   and returns:
   - errors, each stopping the template from being used, with the change to
     make in the template: a file that is not a Word document, one saved
     as Strict Open XML, macros, content linked from outside the file, a
     body anchor marked more than once or in the wrong place, fields
     docxtemplater cannot read, or a template the report cannot be laid
     out in at all (a trial report is rendered onto it to find out);
   - warnings, each saying what the report will look like and how to change
     that: heading, list or table styles the template lacks, which Word's
     built-in ones stand in for, a Normal style colour that Word shows in
     table header rows in place of the table style's own, and a link to an
     attached template, which the report leaves out;
   - what a mapping needs: whether the template marks where the report body
     goes, its top-level paragraphs (the places it could go), and the fields
     and named content controls it holds that Auditpad does not fill itself.

   A mapping is { placement, fields }: placement is null for a template
   with its own anchor, else { mode: 'end' } or { mode: 'replace',
   paragraph, text }; fields maps each of the template's own field and
   content-control names to one of FIELDS, or to '' to leave it blank.
   suggestMapping() proposes one deterministically, from the names alone,
   and prepare() applies one to a composed report.

   Loads in the browser as a classic script (window.FettleTemplateCheck)
   after report-docx-writer.js, and in Node through require. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./report-docx-writer.js'));
	} else {
		root.FettleTemplateCheck = factory(root.FettleDocxWriter);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (writer) {
	'use strict';

	if (!writer || typeof writer.inspect !== 'function') throw new Error('The Word writer is unavailable.');

	/* The values Auditpad can put in a template's own fields, in the order a
	   mapping offers them. Auditpad's own field names fill themselves. */
	const FIELDS = Object.freeze([
		Object.freeze({ id: 'report_title', label: 'Report title' }),
		Object.freeze({ id: 'project_title', label: 'Project title' }),
		Object.freeze({ id: 'report_month', label: 'Dates of testing' }),
		Object.freeze({ id: 'publication_date', label: 'Date the report is issued' }),
		Object.freeze({ id: 'tester_name', label: 'Tester names' }),
		Object.freeze({ id: 'tester_department', label: 'Tester departments' }),
		Object.freeze({ id: 'organisation', label: 'Organisation' }),
		Object.freeze({ id: 'project_url', label: 'Project URL' }),
		Object.freeze({ id: 'contact_line', label: 'Contact for questions' }),
		Object.freeze({ id: 'standard', label: 'Conformance target' }),
		Object.freeze({ id: 'report_version', label: 'Report version' }),
	]);
	const FIELD_IDS = FIELDS.map(field => field.id);

	// Names a template commonly gives these values, compared with case,
	// spaces, hyphens and underscores removed.
	const SYNONYMS = Object.freeze({
		report_title: ['title', 'reporttitle', 'documenttitle', 'doctitle'],
		project_title: ['project', 'projectname', 'projecttitle', 'service', 'servicename', 'system', 'systemname', 'website', 'websitename', 'sitename', 'product', 'productname'],
		report_month: ['month', 'reportmonth', 'testingmonth', 'auditmonth', 'testmonth'],
		publication_date: ['date', 'reportdate', 'issuedate', 'dateofissue', 'publicationdate', 'publishdate', 'publisheddate'],
		tester_name: ['author', 'authors', 'auditor', 'auditors', 'tester', 'testers', 'testername', 'preparedby', 'reviewer'],
		tester_department: ['department', 'team', 'testerdepartment', 'unit', 'division'],
		organisation: ['organisation', 'organization', 'company', 'companyname', 'organisationname', 'organizationname'],
		project_url: ['url', 'link', 'address', 'websiteurl', 'siteurl', 'projecturl', 'weburl'],
		contact_line: ['contact', 'contactdetails', 'contactline', 'enquiries'],
		standard: ['standard', 'wcag', 'wcagversion', 'conformancetarget', 'target', 'guidelines'],
		report_version: ['version', 'reportversion', 'documentversion', 'versionnumber'],
	});

	const COPY = Object.freeze({
		notWord: 'This file is not a Word document Auditpad can read. Choose a .docx file saved from Word or another word processor.',
		fieldsUnreadable: 'Some of the template’s {{ }} fields cannot be read: {details}. Correct them in Word, then choose the template again.',
		layoutFailed: 'The report cannot be laid out in this template: {details}. Correct the template in Word, then choose it again.',
		headingsMissing: 'The template has no {styles} style. Those report headings use Word’s built-in style; add it to the template to use your own.',
		headingsMissingMany: 'The template has no {styles} styles. Those report headings use Word’s built-in styles; add them to the template to use your own.',
		listMissing: 'The template has no List Bullet style with bullets. Report lists use Word’s List Paragraph style with plain bullets.',
		tableMissing: 'The template has no table style with a formatted header row. Report tables use Word’s Table Grid with bold header text.',
		colourOverride: 'The template’s {normal} style sets a text colour, and Word shows it in table header rows instead of the colour the {table} table style sets. To keep header text readable, set the {normal} style’s font colour to Automatic.',
		noStyles: 'The template has no styles of its own. The report uses Word’s built-in styles.',
		attachedTemplate: 'The template is attached to another template outside the file. The report leaves out that link.',
	});

	// Writer refusals the check passes on as they are worded, by code.
	const WRITER_REFUSALS = Object.freeze({ macros: 'macros', linkedContent: 'linked-content', strictFormat: 'strict-format' });

	function format(template, values) {
		return String(template).replace(/\{(\w+)\}/g, (match, key) => (
			Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match));
	}

	const compact = name => String(name || '').toLowerCase().replace(/[\s_\-.]+/g, '');
	const titleCase = name => String(name || '').replace(/(^|\s)\S/g, ch => ch.toUpperCase());

	// A small report with every block the writer renders: headings to the
	// third level, a link, nested and numbered lists and a table with a
	// header row. Rendered onto the template to prove it can take one.
	const TRIAL = Object.freeze({
		body: [
			{ type: 'heading', level: 1, runs: [{ text: 'Trial' }] },
			{ type: 'heading', level: 2, runs: [{ text: 'Trial' }] },
			{ type: 'heading', level: 3, runs: [{ text: 'Trial' }] },
			{ type: 'paragraph', runs: [{ text: 'Trial ' }, { text: 'link', href: 'https://www.w3.org/TR/WCAG22/' }] },
			{ type: 'list', ordered: false, items: [{ runs: [{ text: 'Trial' }], children: { ordered: false, items: [{ runs: [{ text: 'Trial' }] }] } }] },
			{ type: 'list', ordered: true, items: [{ runs: [{ text: 'Trial' }] }] },
			{ type: 'table', header: ['Trial', 'Trial'], rows: [['Trial', 'Trial']] },
		],
		fields: {},
		language: 'en-GB',
	});

	/* Every field name a report format fills itself, which an organisation's
	   template need not map: the format layout's template fields and the
	   audit target label. */
	function reportFieldNames(layout) {
		const fields = layout && Array.isArray(layout.templateFields) ? layout.templateFields : [];
		return fields.concat(['audit_target_label']);
	}

	/* Judge a template. `options.libraries` as for the writer;
	   `options.fettleFieldNames` lists the fields the report fills itself
	   (reportFieldNames). */
	function check(templateBytes, options) {
		const opts = options || {};
		const result = {
			status: 'blocked',
			errors: [],
			warnings: [],
			needsPlacement: false,
			paragraphs: [],
			ownFields: [],
			inspection: null,
		};
		let inspection;
		try {
			inspection = writer.inspect(templateBytes, opts);
		} catch (error) {
			const message = String(error && error.message || error);
			const refusal = Object.keys(WRITER_REFUSALS).find(key => writer.COPY[key] === message);
			result.errors.push(refusal ? { code: WRITER_REFUSALS[refusal], message } : { code: 'not-word', message: COPY.notWord });
			return result;
		}
		result.inspection = inspection;
		result.paragraphs = inspection.paragraphs;
		result.needsPlacement = inspection.anchors.count === 0;
		if (inspection.anchors.problem) result.errors.push({ code: 'body-anchor', message: inspection.anchors.problem });
		if (inspection.fieldProblem) result.errors.push({ code: 'fields-unreadable', message: format(COPY.fieldsUnreadable, { details: inspection.fieldProblem }) });

		const fettleNames = new Set(FIELD_IDS.concat(opts.fettleFieldNames || []));
		inspection.fields.filter(name => !fettleNames.has(name)).forEach(name => result.ownFields.push({ name, kind: 'field', text: '' }));
		inspection.controls.filter(control => !fettleNames.has(control.name) && !result.ownFields.some(f => f.name === control.name))
			.forEach(control => result.ownFields.push({ name: control.name, kind: 'control', text: control.text }));

		const styles = inspection.styles;
		if (!styles.hasStylesPart) result.warnings.push({ code: 'no-styles', message: COPY.noStyles });
		else {
			const missing = [1, 2, 3, 4].filter(level => !styles.headings[level]).map(level => `Heading ${level}`);
			if (missing.length === 1) result.warnings.push({ code: 'headings-missing', message: format(COPY.headingsMissing, { styles: missing[0] }) });
			else if (missing.length) {
				const named = missing.slice(0, -1).join(', ') + ' and ' + missing[missing.length - 1];
				result.warnings.push({ code: 'headings-missing', message: format(COPY.headingsMissingMany, { styles: named }) });
			}
			if (!styles.bulletList) result.warnings.push({ code: 'list-missing', message: COPY.listMissing });
			if (!styles.table || !styles.table.firstRow) result.warnings.push({ code: 'table-missing', message: COPY.tableMissing });
			else if (styles.normalColour && (styles.table.headerColour || styles.table.headerFill)) {
				result.warnings.push({
					code: 'colour-override',
					message: format(COPY.colourOverride, { normal: titleCase(styles.normal || 'normal'), table: titleCase(styles.table.name) }),
				});
			}
		}
		if (inspection.attachedTemplate) result.warnings.push({ code: 'attached-template', message: COPY.attachedTemplate });

		if (!result.errors.length) {
			try {
				const placed = result.needsPlacement ? writer.placeBody(templateBytes, { mode: 'end' }, opts) : templateBytes;
				writer.render(placed, TRIAL, opts);
			} catch (error) {
				// The writer's message may end in its own full stop, and the
				// sentence it sits in supplies one.
				const details = String(error && error.message || error).trim().replace(/\.$/, '');
				result.errors.push({ code: 'layout-failed', message: format(COPY.layoutFailed, { details }) });
			}
		}
		result.status = result.errors.length ? 'blocked' : 'ready';
		return result;
	}

	/* A mapping proposed from the template's names alone: the report body
	   at the end of a template with no anchor, and each of the template's own
	   fields matched to an Auditpad value by name, else left blank. */
	function suggestMapping(result) {
		const fields = {};
		(result.ownFields || []).forEach(field => {
			const key = compact(field.name);
			const match = FIELD_IDS.find(id => compact(id) === key || SYNONYMS[id].includes(key));
			fields[field.name] = match || '';
		});
		return { placement: result.needsPlacement ? { mode: 'end' } : null, fields };
	}

	/* The stored mapping, kept to what the template still offers. */
	function normaliseMapping(mapping, result) {
		const given = mapping && typeof mapping === 'object' ? mapping : {};
		const suggested = suggestMapping(result);
		let placement = null;
		if (result.needsPlacement) {
			const p = given.placement;
			const paragraph = p && p.mode === 'replace' ? result.paragraphs[Number(p.paragraph)] : null;
			placement = paragraph && !paragraph.endsSection && paragraph.text === p.text
				? { mode: 'replace', paragraph: paragraph.index, text: paragraph.text }
				: { mode: 'end' };
		}
		const fields = {};
		Object.keys(suggested.fields).forEach(name => {
			const chosen = given.fields && Object.prototype.hasOwnProperty.call(given.fields, name) ? given.fields[name] : suggested.fields[name];
			fields[name] = FIELD_IDS.includes(chosen) ? chosen : '';
		});
		return { placement, fields };
	}

	/* The text of each Auditpad value for one composed report
	   (FettleReportDocument.compose's result). */
	function fieldValues(composed) {
		const fields = (composed && composed.model && composed.model.fields) || {};
		const metadata = (composed && composed.metadata) || {};
		const dates = (composed && composed.dates) || {};
		return {
			report_title: metadata.title || '',
			project_title: fields.project_title || '',
			report_month: fields.report_month || '',
			publication_date: dates.issuedDateText || '',
			tester_name: fields.tester_name || '',
			tester_department: fields.tester_department || '',
			organisation: metadata.author || '',
			project_url: fields.project_url || '',
			contact_line: fields.contact_line || '',
			standard: 'WCAG 2.2 AA',
			report_version: (composed && composed.reportVersion) || '',
		};
	}

	/* The template bytes and model a composed report renders with under a
	   mapping: the body anchor placed, and the template's own fields and
	   content controls given their mapped values. Auditpad's own field names
	   keep the values the report gives them. */
	function prepare(templateBytes, mapping, composed, result, options) {
		const normal = normaliseMapping(mapping, result);
		const values = fieldValues(composed);
		const fields = Object.assign({}, values, composed.model.fields || {});
		const controls = {};
		// A content control named after one of Auditpad's own fields takes that
		// field's value, as a {{ }} field of the same name would.
		((result.inspection && result.inspection.controls) || []).forEach(control => {
			if (Object.prototype.hasOwnProperty.call(fields, control.name)) controls[control.name] = String(fields[control.name] ?? '');
		});
		(result.ownFields || []).forEach(field => {
			const id = normal.fields[field.name];
			const text = id ? values[id] : '';
			if (field.kind === 'control') {
				if (id) controls[field.name] = text;
			} else {
				fields[field.name] = text;
			}
		});
		const bytes = normal.placement ? writer.placeBody(templateBytes, normal.placement, options) : templateBytes;
		return {
			templateBytes: bytes,
			model: Object.assign({}, composed.model, { fields, controls }),
			mapping: normal,
		};
	}

	/* The organisation template's own fields a rendered report left blank –
	   mapped to nothing, or to a value the audit does not hold – then any
	   field the writer found no value for. Each is { name, kind, mapped }:
	   `mapped` is true for a field the mapping lists, so the mapping can fill
	   it. `result` is the check result, or null when the template was not
	   checked; `model` is the model the report rendered with. */
	function unfilledFields(result, model, missing) {
		const out = [];
		const seen = new Set();
		const rendered = model || {};
		((result && result.ownFields) || []).forEach(field => {
			const value = field.kind === 'control' ? (rendered.controls || {})[field.name] : (rendered.fields || {})[field.name];
			if (value != null && String(value).trim()) return;
			seen.add(field.name);
			out.push({ name: field.name, kind: field.kind, mapped: true });
		});
		(missing || []).forEach(name => {
			if (seen.has(name)) return;
			seen.add(name);
			out.push({ name, kind: 'field', mapped: false });
		});
		return out;
	}

	return Object.freeze({
		check,
		reportFieldNames,
		suggestMapping,
		normaliseMapping,
		fieldValues,
		prepare,
		unfilledFields,
		FIELDS,
		COPY,
	});
}));
