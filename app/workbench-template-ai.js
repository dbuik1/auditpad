/* Auditpad Workbench – AI help fitting the report to an organisation's Word
   template.

   The template-mapping-assist feature (fettle-ai.js) asks an AI service how
   a checked template (report-template-check.js) takes the report: where
   the report body goes when the template marks no place for it, and which
   of Auditpad's cover values fills each of the template's own fields. This
   module holds everything about that request that is not transport, so the
   Workbench and the evaluation tool (tools/eval_template_mapping.js) build
   and check it the same way:

   - outline() reduces a check result to what the request may carry: each
     non-empty top-level paragraph as an id, its style name, its heading
     level and the ids of the fields it holds, with a short excerpt of its
     text kept apart; and each of the template's own fields and content
     controls as an id, its name and its kind. Never the document itself.
   - request() builds the request from an outline, Auditpad's cover values
     (their ids and labels, never an audit's values) and what the report
     body needs, inside the context fields the auditor's settings allow.
   - verify() checks a reply against the outline. Every suggestion that
     names an id the outline does not hold, a cover value Auditpad does not
     have, or a place the report cannot go is discarded on its own; the
     rest come back as a mapping proposal the auditor confirms or changes.

   Nothing here applies a mapping. The name-matching suggestion in
   report-template-check.js stays the baseline, with AI on or off.

   UMD: browser global `WorkbenchTemplateAi`, loaded after fettle-ai.js and
   report-template-check.js; module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./fettle-ai.js'), require('./report-template-check.js'));
	} else {
		root.WorkbenchTemplateAi = factory(root.FettleAi, root.FettleTemplateCheck);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (FettleAi, templateCheck) {
	'use strict';

	const FEATURE_ID = 'template-mapping-assist';
	const entry = FettleAi && FettleAi.featureById ? FettleAi.featureById(FEATURE_ID) : null;
	// The manifest's cap is the ceiling on what one request carries: this
	// many paragraphs and this many fields, each excerpt cut to this length.
	const MAX_ITEMS = entry ? entry.cap.items : 60;
	const EXCERPT_CHARS = entry ? entry.cap.charsPerItem : 80;
	const END = 'end';
	const FIELD_PATTERN = /\{\{\s*(?:r\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

	const coverValueIds = () => ((templateCheck && templateCheck.FIELDS) || []).map(field => field.id);

	function flat(text) {
		return String(text || '').replace(/\s+/g, ' ').trim();
	}

	function excerpt(text) {
		const value = flat(text);
		return value.length > EXCERPT_CHARS ? `${value.slice(0, EXCERPT_CHARS - 1).trim()}…` : value;
	}

	function headingLevel(style) {
		const match = /^heading\s*(\d)$/.exec(String(style || '').trim());
		return match ? Number(match[1]) : null;
	}

	/* The outline of a checked template: { needsPlacement, paragraphs,
	   fields, left }. A paragraph is { id, index, style, level, placeable,
	   holds, text }: placeable is whether the report body may go in its
	   place, as the mapping offers it, and holds lists the ids of the
	   template fields written in it. A field is { id, name, kind, text },
	   text being a content control's placeholder. `left` counts what the cap
	   left out. */
	function outline(result) {
		const source = result || {};
		const allFields = Array.isArray(source.ownFields) ? source.ownFields : [];
		const fields = allFields.slice(0, MAX_ITEMS).map((field, index) => ({
			id: `f${index + 1}`,
			name: String(field.name),
			kind: field.kind === 'control' ? 'control' : 'field',
			text: field.kind === 'control' ? excerpt(field.text) : '',
		}));
		const byName = new Map(fields.map(field => [field.name, field.id]));
		const written = (Array.isArray(source.paragraphs) ? source.paragraphs : []).filter(paragraph => flat(paragraph.text));
		const paragraphs = written.slice(0, MAX_ITEMS).map(paragraph => {
			const holds = [];
			for (const match of String(paragraph.text).matchAll(FIELD_PATTERN)) {
				const id = byName.get(match[1]);
				if (id && !holds.includes(id)) holds.push(id);
			}
			const style = String(paragraph.style || 'normal');
			return {
				id: `p${paragraph.index}`,
				index: paragraph.index,
				style,
				level: headingLevel(style),
				placeable: !paragraph.endsSection,
				holds,
				text: excerpt(paragraph.text),
			};
		});
		return {
			needsPlacement: source.needsPlacement === true,
			paragraphs,
			fields,
			left: { paragraphs: written.length - paragraphs.length, fields: allFields.length - fields.length },
		};
	}

	// The reply shape. Ids travel as plain strings rather than enumerations,
	// so one suggestion naming something the outline does not hold is
	// discarded on its own rather than failing the whole reply.
	const SCHEMA = Object.freeze({
		type: 'object',
		additionalProperties: false,
		required: ['body', 'fields'],
		properties: {
			body: { type: 'string', maxLength: 40 },
			fields: {
				type: 'array',
				maxItems: MAX_ITEMS,
				items: {
					type: 'object',
					additionalProperties: false,
					required: ['field', 'value'],
					properties: {
						field: { type: 'string', maxLength: 40 },
						value: { type: 'string', maxLength: 40 },
					},
				},
			},
		},
	});

	const TASK = [
		'Fit an accessibility report into an organisation\'s Word template. The data is an outline of the template, not the document.',
		'templateOutline lists its paragraphs by id, with each style name, heading level and the ids of the template fields written in it. templateExcerpts, where present, gives the start of each paragraph\'s text and each content control\'s placeholder. templateFields lists the template\'s own fields and content controls by id. coverValues lists the values the report can put in a field, by id.',
		'For each field in templateFields, give the id of the cover value that belongs in it, or an empty string where none fits or you are not sure. Use only ids from the data.',
		'body: where bodyRequirements.needsPlacement is true, give the id of the one placeable paragraph that stands in for the report\'s content – for example, a line saying the findings or report go here – or "end" to put the report after the last paragraph. Choose "end" unless a paragraph is plainly such a placeholder. Never choose a title, a cover line, a contents line or a paragraph that holds a field. Where needsPlacement is false, give an empty string.',
	].join('\n');

	// What the body needs from the template, for the model to place it.
	function bodyRequirements(view) {
		return {
			needsPlacement: view.needsPlacement,
			content: 'the whole report: headings at levels 1 to 4, paragraphs, bulleted and numbered lists, and tables',
			places: view.needsPlacement ? ['end', 'one placeable paragraph, which the report replaces'] : [],
		};
	}

	function coverValues() {
		return ((templateCheck && templateCheck.FIELDS) || []).map(field => ({ id: field.id, label: field.label }));
	}

	/* The request for one outline. `allowed` lists the context fields the
	   auditor's settings allow (FettleAi.contextFieldsFor); a field outside
	   it is not built. Returns what FettleAi's client.complete takes, less
	   the signal. */
	function request(view, allowed) {
		const fieldsAllowed = Array.isArray(allowed) ? allowed : (entry ? entry.sends.slice() : []);
		const may = name => fieldsAllowed.includes(name);
		const context = {};
		if (may('templateOutline')) {
			context.templateOutline = view.paragraphs.map(paragraph => {
				const item = { id: paragraph.id, style: paragraph.style, placeable: paragraph.placeable };
				if (paragraph.level !== null) item.level = paragraph.level;
				if (paragraph.holds.length) item.holds = paragraph.holds.slice();
				return item;
			});
		}
		if (may('templateFields')) context.templateFields = view.fields.map(field => ({ id: field.id, name: field.name, kind: field.kind }));
		if (may('templateExcerpts')) {
			const excerpts = view.paragraphs.map(paragraph => ({ id: paragraph.id, text: paragraph.text }))
				.concat(view.fields.filter(field => field.text).map(field => ({ id: field.id, text: field.text })));
			if (excerpts.length) context.templateExcerpts = excerpts;
		}
		if (may('coverValues')) context.coverValues = coverValues();
		if (may('bodyRequirements')) context.bodyRequirements = bodyRequirements(view);
		Object.keys(context).forEach(key => {
			if (FettleAi && FettleAi.contextValueCarries && !FettleAi.contextValueCarries(context[key])) delete context[key];
		});
		return {
			feature: FEATURE_ID,
			context,
			system: FettleAi.systemPrompt(TASK),
			user: FettleAi.wrapUntrusted('TEMPLATE-OUTLINE', JSON.stringify(context)),
			schema: SCHEMA,
			schemaName: FEATURE_ID,
			maxTokens: 1200,
			temperature: 0,
		};
	}

	/* A reply checked against the outline it answers. Returns null for a
	   reply that is not an object; else { placement, fields, kept,
	   discarded }: placement is null where nothing usable was suggested,
	   else { mode: 'end' } or { mode: 'replace', paragraph, text } with the
	   paragraph's full text; fields maps each template field name the reply
	   gave a usable value for to a cover value id, or '' to leave it blank.
	   `result` is the check result the outline came from, for the full
	   paragraph text. */
	function verify(reply, view, result) {
		if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null;
		const allowedValues = coverValueIds();
		const fieldsById = new Map(view.fields.map(field => [field.id, field]));
		const paragraphsById = new Map(view.paragraphs.map(paragraph => [paragraph.id, paragraph]));
		let kept = 0;
		let discarded = 0;
		let placement = null;
		const body = typeof reply.body === 'string' ? reply.body.trim() : '';
		if (body) {
			const paragraph = paragraphsById.get(body);
			const full = paragraph && result && Array.isArray(result.paragraphs) ? result.paragraphs[paragraph.index] : null;
			if (!view.needsPlacement) discarded += 1;
			else if (body === END) { placement = { mode: 'end' }; kept += 1; }
			else if (paragraph && paragraph.placeable && !paragraph.holds.length && full) {
				placement = { mode: 'replace', paragraph: paragraph.index, text: full.text };
				kept += 1;
			} else discarded += 1;
		}
		const fields = {};
		(Array.isArray(reply.fields) ? reply.fields : []).forEach(item => {
			const id = item && typeof item.field === 'string' ? item.field.trim() : '';
			const value = item && typeof item.value === 'string' ? item.value.trim() : null;
			const field = fieldsById.get(id);
			if (!field || value === null || Object.prototype.hasOwnProperty.call(fields, field.name)
				|| (value !== '' && !allowedValues.includes(value))) {
				discarded += 1;
				return;
			}
			fields[field.name] = value;
			kept += 1;
		});
		return { placement, fields, kept, discarded };
	}

	return Object.freeze({
		FEATURE_ID,
		SCHEMA,
		TASK,
		EXCERPT_CHARS,
		MAX_ITEMS,
		outline,
		request,
		verify,
	});
}));
