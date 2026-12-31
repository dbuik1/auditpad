/* Auditpad Workbench – Word report and Word statement generation in the page.

   The Workbench writes both Word documents with the JavaScript engine the
   command line uses (report-docx-writer.js, report-document.js,
   statement-document.js), from the vendored PizZip and docxtemplater
   builds, so an audit never leaves the computer and nothing is downloaded
   to produce a document. The report kit's tagged template travels as
   report-template-data.js, so generation works from a double-clicked
   file:// copy as well as a served one, and this module makes no request
   of any kind. A report format a team pack supplies (workbench-report-kits.js)
   brings its own tagged template inside its report kit document, so the
   organisation's format is written here too.

   The report renders on Auditpad's own template, or on an organisation's
   own Word template that the auditor chooses here. That template is
   checked (report-template-check.js), kept with its mapping in this
   browser only (workbench-template-store.js), and never written into an
   audit, an export or a backup.

   Before generating, the dialog counts the parts of the report still to
   complete – each [to be completed] marker the report would print and each
   required detail missing – and lists them behind a disclosure, each with a
   way to the field that fills it (script.js resolves the field). The report
   can still be generated.

   Once the report is generated the status sits under the dialog's heading,
   above the list, which closes; where the host names a next step (script.js
   offers the accessibility statement while it is incomplete) a button
   under the status goes there, and takes focus.

   Where the auditor has turned on AI help with template mapping, the
   mapping disclosure offers to ask for suggestions (workbench-template-ai.js
   builds and checks the request; script.js supplies the transport, the
   wording and whether the feature is on). Suggestions are filled into the
   mapping's choices, marked, and used only once the auditor keeps them.

   Loads after the engine scripts and before script.js. UMD: browser global
   `WorkbenchGenerate`, module in Node (tests/js/smoke_generate_unfilled_fields.js,
   tests/js/smoke_ai_template_mapping.js). script.js supplies the window, the
   audit document, the dialog helpers, the notice surface, the template store,
   the template AI host and what a generated report issues, so this module
   holds no Workbench state. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'), require('./picker-markup.js'), require('./workbench-key-check.js'));
	} else {
		root.WorkbenchGenerate = factory(root.WorkbenchUtils, root.FettlePicker, root.WorkbenchKeyCheck);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils, FettlePicker, KeyCheck) {
	'use strict';

	// Final report's Generate Word report button, which script.js draws.
	const MENU_BUTTON_ID = 'generate-report-btn';
	const DIALOG_CLASS = 'generate-report-overlay';
	const DOCX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
	const TEMPLATE_ACCEPT = '.docx,.dotx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.wordprocessingml.template';
	const REPORT_KIT_FOLDER = 'report-kit';
	// Long template paragraphs are cut to this many characters where the
	// placement list names them.
	const PARAGRAPH_PREVIEW = 70;

	// The mapping disclosure's name, which the status after generating also
	// points at.
	const MAPPING_SUMMARY = 'Report placement and fields';

	const COPY = Object.freeze({
		menuLabel: 'Generate Word report',
		dialogHeading: 'Generate Word report',
		versionLabel: 'Report version',
		versionDraft: 'Draft',
		versionFinal: 'Final',
		templateLabel: 'Template:',
		defaultTemplateName: 'Auditpad report template',
		templateHoldsKey: where => `This file seems to hold a key or password ${where}. Take it out in Word, then choose the file again.`,
		templateNameHidden: 'A file with a key in its name',
		templateUnchecked: 'Auditpad could not read every part of this file, so it could not check it. Save a new copy in Word, then choose that.',
		templateNameHoldsKey: 'The name of this file seems to hold a key or password. Rename the file, then choose it again.',
		templateKept: 'Kept in this browser only.',
		localTemplate: 'Choose your team’s Word template from your device. Auditpad stores it in this browser. The public download includes the Auditpad template.',
		templateNotKept: 'This browser did not keep the template. Choose it again the next time you generate a report.',
		chooseTemplate: 'Use your organisation’s template…',
		replaceTemplate: 'Choose another template…',
		removeTemplate: 'Remove template',
		templateFileLabel: 'Organisation template file',
		templateChecking: 'Checking the template…',
		templateUnreadableFile: 'The file could not be read. Choose it again.',
		templateRejected: name => `${name} cannot be used:`,
		templateRejectedAction: 'Correct the template in Word, then choose it again.',
		decisionsTitle: 'These criteria need a decision.',
		templateNotes: 'How the report looks in this template:',
		mappingSummary: MAPPING_SUMMARY,
		placementLabel: 'Where the report goes',
		placementEnd: 'At the end of the document',
		placementReplace: text => `In place of “${text}”`,
		placementReplaceUnder: (text, heading) => `In place of “${text}” under “${heading}”`,
		placementOccurrence: (label, number, total) => `${label} – ${number} of ${total}`,
		fieldLabel: name => `{{${name}}}`,
		controlLabel: name => `${name} (content control)`,
		fieldBlank: 'Leave blank',
		generateLabel: 'Generate Word report',
		cancelLabel: 'Cancel',
		closeLabel: 'Close',
		statusGenerating: 'Generating the report…',
		statusDone: 'Report generated. Check your downloads for the Word file.',
		nextStep: name => `Next: ${name}`,
		statusDoneSkipped: count => `Report generated without ${count} screenshot${count === 1 ? '' : 's'} that could not be added. Check your downloads for the Word file.`,
		statusUnfilled: labels => `Template field${labels.length === 1 ? '' : 's'} left blank: ${labels.join(', ')}.`,
		statusUnfilledAction: count => `To fill ${count === 1 ? 'it' : 'them'}, choose a value under ${MAPPING_SUMMARY}, then generate the report again.`,
		failureMessage: `The report could not be generated. Export the audit as JSON, then generate the Word report with the Auditpad Report Kit – the ${REPORT_KIT_FOLDER} folder in the Auditpad Suite package, or the Auditpad Report Kit package.`,
		failureTemplate: detail => `The report could not be generated in your organisation’s template: ${detail} Remove the template to use the Auditpad report template.`,
		incompleteSummary: (count, open) => `${count} ${count === 1 ? 'part' : 'parts'} of the report still to complete – ${open ? 'Hide them' : 'Show them'}`,
		incompleteHint: 'Unfilled parts print in square brackets or blank – you can still generate now.',
		incompleteOther: 'Other parts',
		incompleteNext: 'When it is filled in, select Generate Word report at the end of Final report.',
		incompleteGo: 'Go to it',
		incompleteGoLabel: label => `Go to it: ${label}`,
		incompleteNoTarget: 'Complete this in the Word report after you generate it.',
		statementActionLabel: 'Download Word statement',
		statementDone: 'Statement downloaded. Review its bracketed placeholders before sharing it.',
		statementFailureHeading: 'Statement not generated',
		statementFailureMessage: `The statement could not be generated. Export the audit as JSON, then generate the Word statement with the Auditpad Report Kit – the ${REPORT_KIT_FOLDER} folder in the Auditpad Suite package, or the Auditpad Report Kit package.`,
		statementDataMessage: 'This audit carries no statement data. Reload the Workbench, then generate the statement again.',
	});

	// ---- the engine ----

	/* The engine scripts this page loaded, or null when one is missing. */
	function engine(view) {
		if (!view) return null;
		const parts = {
			writer: view.FettleDocxWriter,
			report: view.FettleReportDocument,
			statement: view.FettleStatementDocument,
			template: view.FettleReportTemplate,
			check: view.FettleTemplateCheck,
		};
		if (Object.values(parts).some(part => !part)) return null;
		const Docxtemplater = view.docxtemplater || view.Docxtemplater;
		if (!view.PizZip || !Docxtemplater || !view.DOMParser || !view.XMLSerializer) return null;
		// Handed to every writer call, so the engine runs on this page's own
		// copies whatever the global scope holds.
		parts.options = { libraries: { PizZip: view.PizZip, Docxtemplater, DOMParser: view.DOMParser, XMLSerializer: view.XMLSerializer } };
		// The report formats the page was given; a supplied one may bring
		// its own tagged template.
		parts.content = view.FettleReportContent || null;
		return parts;
	}

	/* Can this page write Word documents? Needs only the engine scripts, so
	   a file:// copy qualifies. */
	function isAvailable(view) {
		return !!(engine(view) && view.Blob);
	}

	/* What reading or reframing a Word file outside a report takes, or null
	   when the page is missing a part: { writer, libraries }. */
	function documentEngine(view) {
		const parts = engine(view);
		return parts && { writer: parts.writer, libraries: parts.options.libraries };
	}

	// Every field name the audit's report format fills itself, which a
	// template need not map. Without an audit, or for a format this page was
	// not given, the shipped format's fields.
	function fettleFieldNames(parts, auditDocument) {
		const kit = reportFormat(parts, auditDocument).kit;
		return parts.check.reportFieldNames(kit ? kit.layout : { templateFields: parts.report.REQUIRED_TEMPLATE_FIELDS || [] });
	}

	/* Does this export carry the statement data the statement is built from? */
	function hasStatementData(auditDocument) {
		if (!auditDocument || typeof auditDocument !== 'object') return false;
		// An undefined value is dropped by JSON.stringify, so it counts as
		// absent here too.
		return auditDocument.statementData !== undefined && auditDocument.statementData !== null;
	}

	// `guess` is set where only the person can say whether it is a key, for
	// WorkbenchKeyCheck.settle to ask.
	function checkTemplate(parts, bytes, auditDocument, name) {
		let key = null;
		let unchecked = false;
		try {
			key = KeyCheck.inName(name || '') || KeyCheck.inZip(bytes, parts.options.libraries);
		} catch (_) {
			unchecked = true;
		}
		if (key) {
			const where = KeyCheck.place(key);
			return { status: 'blocked', code: 'key', where, kind: key.sure ? key.kind : undefined, guess: key.sure ? null : key, errors: [{ message: key.name ? COPY.templateNameHoldsKey : COPY.templateHoldsKey(where) }] };
		}
		const result = parts.check.check(bytes, Object.assign({ fettleFieldNames: fettleFieldNames(parts, auditDocument) }, parts.options));
		// The template check says more about a file that is not a Word document.
		return unchecked && result.status === 'ready' ? { status: 'blocked', code: 'unchecked', errors: [{ message: COPY.templateUnchecked }] } : result;
	}
	const nameToShow = name => (KeyCheck.inName(name) ? COPY.templateNameHidden : name);

	/* Check an organisation template and, when it passes, keep it in this
	   browser's template store. The one path for every template that
	   reaches the store – one the auditor chooses here, or one an
	   organisation's signed pack carries – so both pass the same check.
	   `record` is { name, bytes, mapping? }; a mapping the record brings is
	   kept to what the template offers. `auditDocument`, when given, names
	   the report format whose fields the template need not map. Resolves
	   to { ok: true, record, result, mapping, kept } or { ok: false,
	   errors }. */
	async function keepTemplate(view, store, record, auditDocument) {
		const parts = engine(view);
		if (!parts) return { ok: false, errors: [{ message: COPY.templateUnreadableFile }] };
		const bytes = record && record.bytes;
		const name = String((record && record.name) || 'template.docx');
		const result = bytes ? checkTemplate(parts, bytes, auditDocument, name) : { status: 'blocked', errors: [{ message: COPY.templateUnreadableFile }] };
		if (result.status !== 'ready') return { ok: false, code: result.code, where: result.where, kind: result.kind, guess: result.guess || null, errors: result.errors || [] };
		const mapping = record.mapping ? parts.check.normaliseMapping(record.mapping, result) : parts.check.suggestMapping(result);
		const kept = store ? await store.put({ name, bytes, mapping }) : false;
		return { ok: true, record: { name, bytes, mapping }, result, mapping: parts.check.normaliseMapping(mapping, result), kept };
	}

	function decodeBase64(text) {
		const binary = globalThis.atob(String(text));
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
		return bytes;
	}

	/* The report format the audit asks for, from the formats this page was
	   given (report-content-contract.js), with the tagged template a
	   supplied format brings as bytes; { kit: null } when the page carries
	   no format registry, so the composer chooses as it always has. */
	function reportFormat(parts, auditDocument) {
		const kit = reportFormatKit(parts, auditDocument);
		return { kit, template: kit && kit.template ? decodeBase64(kit.template) : null };
	}

	// The format's record alone, without decoding its template.
	function reportFormatKit(parts, auditDocument) {
		const content = parts.content;
		if (!content || typeof content.kitForId !== 'function') return null;
		const preferences = auditDocument && auditDocument.preferences && typeof auditDocument.preferences === 'object' ? auditDocument.preferences : {};
		const id = String(preferences.reportKit || '').trim();
		if (!id || !Object.prototype.hasOwnProperty.call(content.kits, id)) return null;
		return content.kits[id];
	}

	/* The paragraphs of the tagged template the audit's report is written
	   on: its format's own, else Auditpad's, from the same per-template read
	   the Word report composes from. */
	function reportSkeleton(parts, auditDocument) {
		const kit = reportFormatKit(parts, auditDocument);
		const source = kit && kit.template ? kit.template : parts.template;
		const cached = templateReads.get(source);
		if (cached) return cached.skeleton;
		const tagged = kit && kit.template ? decodeBase64(kit.template) : parts.template.bytes();
		return readTemplate(parts, source, tagged).skeleton;
	}

	/* The same paragraphs, for the report model the Workbench's previews
	   read, so a preview heads each area as the Word report does; null
	   where the engine is not on the page or the template cannot be read. */
	function reportSkeletonFor(view, auditDocument) {
		const parts = engine(view);
		if (!parts) return null;
		try {
			return reportSkeleton(parts, auditDocument);
		} catch (error) {
			return null;
		}
	}

	/* What a composition of one audit document's report is asked for: the
	   format from the formats this page was given, and whether it goes onto
	   an organisation's template, whose own text then stands as it is.
	   report-document.js resolves the rest (reportOptions), as it does for
	   the Workbench's previews and HTML report, which compose from this
	   page's same formats; so every surface composes the report the Word
	   document prints. */
	function reportOptions(parts, auditDocument, organisation) {
		const format = reportFormat(parts, auditDocument);
		return { kit: format.kit || undefined, organisation: !!organisation };
	}

	/* The report for one audit document, as Word bytes and a file stem.
	   `organisation` is { bytes, mapping, result } for an organisation's
	   template, else null for Auditpad's own. */
	/* A template's paragraphs and field names, read once per template. Reading
	   them unzips and parses the whole document, and the readiness count
	   composes the report after every edit. The compose step copies the
	   paragraphs before changing them, so one read serves every call. */
	const TEMPLATE_READ_LIMIT = 8;
	const templateReads = new Map();

	function readTemplate(parts, source, tagged) {
		let read = templateReads.get(source);
		if (!read) {
			read = {
				skeleton: parts.writer.readSkeleton(tagged, parts.options),
				fieldNames: parts.writer.templateFieldNames(tagged, parts.options),
			};
			if (templateReads.size >= TEMPLATE_READ_LIMIT) templateReads.delete(templateReads.keys().next().value);
			templateReads.set(source, read);
		}
		return read;
	}

	function composeReport(parts, auditDocument, organisation, extra) {
		const format = reportFormat(parts, auditDocument);
		const tagged = format.template || parts.template.bytes();
		const read = readTemplate(parts, format.template ? format.kit.template : parts.template, tagged);
		const composed = parts.report.compose(auditDocument, Object.assign({
			skeleton: read.skeleton,
			fieldNames: read.fieldNames,
			templateName: format.template ? format.kit.id : parts.template.name,
		}, reportOptions(parts, auditDocument, organisation), extra || {}));
		return { composed, tagged };
	}

	function buildReport(parts, auditDocument, organisation) {
		const { composed, tagged } = composeReport(parts, auditDocument, organisation);
		let rendered;
		let unfilled = [];
		if (organisation) {
			const prepared = parts.check.prepare(organisation.bytes, organisation.mapping, composed, organisation.result, parts.options);
			rendered = parts.writer.render(prepared.templateBytes, prepared.model, parts.options);
			unfilled = parts.check.unfilledFields(organisation.result, prepared.model, rendered.missingFields);
		} else {
			rendered = parts.writer.render(parts.writer.bodyOnlyTemplate(tagged, parts.options), composed.model, parts.options);
		}
		return { bytes: rendered.bytes, fileStem: composed.fileStem, images: composed.images, missingFields: rendered.missingFields, unfilledFields: unfilled };
	}

	/* The parts of the report still to complete for one audit document, in
	   the report's order (report-document.js compose's `incomplete`). The
	   screenshots stay as they are, since nothing is written. */
	function incompleteParts(parts, auditDocument, organisation) {
		const { composed } = composeReport(parts, auditDocument, organisation, { images: 'sources' });
		return Array.isArray(composed.incomplete) ? composed.incomplete : [];
	}

	/* The parts still to complete, for a count shown outside the dialog:
	   in the organisation's template where `organisation` is true (one is
	   kept in this browser), else in Auditpad's own; null where the engine is
	   not on the page. */
	function incompletePartsFor(view, auditDocument, organisation) {
		const parts = engine(view);
		if (!parts || !auditDocument) return null;
		return incompleteParts(parts, auditDocument, organisation ? {} : null);
	}

	/* Every distinct picture data URL in the audit document that the Word
	   writer cannot take as it is. */
	function imagesToConvert(parts, auditDocument) {
		const found = new Set();
		const seen = new Set();
		(function walk(value) {
			if (typeof value === 'string') {
				if (parts.report.imageNeedsConversion(value)) found.add(value);
				return;
			}
			if (!value || typeof value !== 'object' || seen.has(value)) return;
			seen.add(value);
			(Array.isArray(value) ? value : Object.values(value)).forEach(walk);
		}(auditDocument));
		return [...found];
	}

	/* One picture redrawn as a PNG data URL at its own pixel size, or null
	   when this browser cannot decode it. */
	function redrawAsPng(view, url) {
		return new Promise(resolve => {
			if (typeof view.Image !== 'function' || !view.document) { resolve(null); return; }
			const picture = new view.Image();
			picture.onload = () => {
				try {
					const width = picture.naturalWidth;
					const height = picture.naturalHeight;
					if (!width || !height) { resolve(null); return; }
					const canvas = view.document.createElement('canvas');
					canvas.width = width;
					canvas.height = height;
					const context = canvas.getContext('2d');
					if (!context) { resolve(null); return; }
					context.drawImage(picture, 0, 0, width, height);
					const png = canvas.toDataURL('image/png');
					resolve(png.startsWith('data:image/png') ? png : null);
				} catch (error) {
					resolve(null);
				}
			};
			picture.onerror = () => resolve(null);
			picture.src = url;
		});
	}

	/* The audit document with each screenshot in a format Word cannot show
	   (WebP, for one) swapped for the same picture as PNG, so the report
	   keeps it. Captions and alternative text sit beside the picture and are
	   untouched, and the pixel size is unchanged, so the report sizes it as
	   before. A picture this browser cannot decode stays as it was, and the
	   report skips it with how to fix it. The document passed in is never
	   changed; one with nothing to convert is returned as it is. */
	async function convertImages(view, parts, auditDocument) {
		const pending = imagesToConvert(parts, auditDocument);
		if (!pending.length) return auditDocument;
		const converted = new Map();
		for (const url of pending) {
			const png = await redrawAsPng(view, url);
			if (png) converted.set(url, png);
		}
		if (!converted.size) return auditDocument;
		const copies = new Map();
		return (function swap(value) {
			if (typeof value === 'string') return converted.get(value) || value;
			if (!value || typeof value !== 'object') return value;
			if (copies.has(value)) return copies.get(value);
			if (Array.isArray(value)) {
				const list = [];
				copies.set(value, list);
				value.forEach(item => list.push(swap(item)));
				return list;
			}
			const copy = {};
			copies.set(value, copy);
			Object.keys(value).forEach(key => { copy[key] = swap(value[key]); });
			return copy;
		}(auditDocument));
	}

	/* The statement for one audit document, on Auditpad's own template. */
	function buildStatement(parts, auditDocument) {
		const composed = parts.statement.compose(auditDocument);
		const template = parts.writer.bodyOnlyTemplate(parts.template.bytes(), parts.options);
		return { bytes: parts.writer.render(template, composed.model, parts.options).bytes, fileStem: composed.fileStem };
	}

	// `mediaType` defaults to Word's; a caller saving another kind of file names its own.
	function downloadDocument(view, bytes, filename, mediaType) {
		const blob = new view.Blob([bytes], { type: mediaType || DOCX_MEDIA_TYPE });
		const url = view.URL.createObjectURL(blob);
		const link = view.document.createElement('a');
		link.href = url;
		link.download = filename;
		link.click();
		const timer = (view.setTimeout || setTimeout)(() => view.URL.revokeObjectURL(url), 60000);
		if (timer && typeof timer.unref === 'function') timer.unref();
	}

	// Lets a status line paint before the synchronous work that follows.
	const nextTurn = view => new Promise(resolve => (view.setTimeout || setTimeout)(resolve, 0));

	function readFile(file) {
		if (file && typeof file.arrayBuffer === 'function') return file.arrayBuffer().then(buffer => new Uint8Array(buffer));
		return Promise.reject(new Error('unreadable'));
	}

	// ---- the dialog ----

	function el(doc, tag, attrs, children) {
		const node = doc.createElement(tag);
		Object.entries(attrs || {}).forEach(([key, value]) => {
			if (value == null || value === false) return;
			if (key === 'text') node.textContent = value;
			else if (key === 'className') node.className = value;
			else node.setAttribute(key, value === true ? '' : String(value));
		});
		(children || []).filter(Boolean).forEach(child => node.appendChild(child));
		return node;
	}

	function preview(text) {
		const flat = String(text || '').replace(/\s+/g, ' ').trim();
		return flat.length > PARAGRAPH_PREVIEW ? `${flat.slice(0, PARAGRAPH_PREVIEW - 1).trim()}…` : flat;
	}

	// The label for each paragraph the report can replace. A template often
	// repeats the same placeholder text, so a repeated label names the
	// nearest heading above it, and labels still alike are numbered in
	// document order.
	function placementLabels(paragraphs) {
		const labels = new Map();
		const isHeading = paragraph => /^(heading \d|title)$/.test(String(paragraph.style || ''));
		const candidates = [];
		let heading = '';
		(paragraphs || []).forEach(paragraph => {
			if (isHeading(paragraph) && paragraph.text.trim()) heading = preview(paragraph.text);
			if (!paragraph.text.trim() || paragraph.endsSection) return;
			candidates.push({ index: paragraph.index, text: preview(paragraph.text), heading });
		});
		const countBy = key => candidates.reduce((counts, item) => counts.set(key(item), (counts.get(key(item)) || 0) + 1), new Map());
		const byText = countBy(item => item.text);
		candidates.forEach(item => {
			item.label = byText.get(item.text) > 1 && item.heading && item.heading !== item.text
				? COPY.placementReplaceUnder(item.text, item.heading)
				: COPY.placementReplace(item.text);
		});
		const byLabel = countBy(item => item.label);
		const seen = new Map();
		candidates.forEach(item => {
			const total = byLabel.get(item.label);
			if (total > 1) {
				const number = (seen.get(item.label) || 0) + 1;
				seen.set(item.label, number);
				labels.set(item.index, COPY.placementOccurrence(item.label, number, total));
			} else {
				labels.set(item.index, item.label);
			}
		});
		return labels;
	}

	let dialogCount = 0;

	/* Open the generate dialog: the template the report uses, a way to
	   choose, replace or remove an organisation's own, its mapping behind a
	   disclosure, and the one primary action. Resolves to the dialog's
	   overlay once it is on the page. */
	async function openDialog(context) {
		const options = context || {};
		const view = options.window;
		const parts = engine(view);
		if (!parts || !isAvailable(view)) return null;
		const doc = view.document;
		const store = options.templateStore || null;
		dialogCount += 1;
		const ids = {
			heading: `generate-report-heading-${dialogCount}`,
			file: `generate-template-file-${dialogCount}`,
			placement: `generate-template-placement-${dialogCount}`,
			status: `generate-report-status-${dialogCount}`,
			field: index => `generate-template-field-${dialogCount}-${index}`,
		};

		// The template in use (null for Auditpad's own), what the check found,
		// the mapping, whether the browser kept it, and a rejected choice to
		// report.
		const state = { record: null, result: null, mapping: null, kept: true, rejected: null, checking: false, busy: false, status: null, ai: { status: 'idle' }, incomplete: [], incompleteOpen: false, next: null, version: null };

		// AI help with the mapping: offered only while the host says the
		// feature is on and the request module is on the page.
		const templateAi = options.templateAi && typeof options.templateAi === 'object' ? options.templateAi : null;
		const TemplateAi = view.WorkbenchTemplateAi || null;
		const aiCopy = templateAi && templateAi.copy ? templateAi.copy : null;
		const aiOffered = () => !!(templateAi && TemplateAi && aiCopy && state.record && state.result
			&& typeof templateAi.available === 'function' && templateAi.available());
		const aiPending = () => state.ai.status === 'offered';

		// The audit document as it stands, or null where it cannot be built;
		// its report format decides which template fields need a mapping.
		const currentDocument = async () => {
			try {
				return typeof options.buildDocument === 'function' ? await options.buildDocument() : null;
			} catch (error) {
				return null;
			}
		};

		const stored = store ? await store.get() : null;
		if (stored) {
			const audit = await currentDocument();
			const result = await KeyCheck.settle(() => checkTemplate(parts, stored.bytes, audit, stored.name), stored.name);
			if (result.status === 'ready') {
				state.record = stored;
				state.result = result;
				state.mapping = parts.check.normaliseMapping(stored.mapping || parts.check.suggestMapping(result), result);
			} else {
				state.rejected = { name: nameToShow(stored.name), errors: result.errors };
			}
		}

		const overlay = el(doc, 'div', { className: `modal-overlay ${DIALOG_CLASS}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': ids.heading });
		overlay.dataset.removeOnClose = 'true';
		const modal = el(doc, 'div', { className: 'modal' });
		overlay.appendChild(modal);
		const fileInput = el(doc, 'input', { type: 'file', id: ids.file, accept: TEMPLATE_ACCEPT, className: 'is-hidden', 'aria-label': COPY.templateFileLabel, tabindex: '-1' });

		const dismiss = () => {
			stopAi();
			if (typeof options.closeModal === 'function') options.closeModal(overlay, { remove: true });
			else if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
		};
		overlay.addEventListener('modal-closed', stopAi);

		// The parts still to complete in the report as the chosen template
		// would print it. A count that cannot be made is left out rather
		// than blocking the report.
		async function countIncomplete() {
			try {
				const auditDocument = await currentDocument();
				state.incomplete = auditDocument ? incompleteParts(parts, auditDocument, state.record ? { bytes: state.record.bytes } : null) : [];
			} catch (error) {
				state.incomplete = [];
			}
		}

		// Each part's way to the field that fills it, from script.js:
		// { go } to jump there, { hint } where no Workbench field fills it,
		// or null.
		const partTarget = part => (part && typeof options.partTarget === 'function' ? options.partTarget(part.source) : null);

		// The parts grouped under the report section each one sits in, in
		// the report's order, each with its jump or where to complete it.
		function incompleteNode(open) {
			if (!state.incomplete.length) return null;
			const sections = [];
			state.incomplete.forEach((part, index) => {
				const name = String(part.section || '').trim() || COPY.incompleteOther;
				let section = sections.find(entry => entry.name === name);
				if (!section) {
					section = { name, items: [] };
					sections.push(section);
				}
				const target = partTarget(part);
				const go = target && typeof target.go === 'function'
					? el(doc, 'button', { type: 'button', className: 'btn btn-sm btn-secondary generate-incomplete-go', 'data-act': 'incomplete-go', 'data-index': String(index), 'aria-label': COPY.incompleteGoLabel(part.label), text: COPY.incompleteGo })
					: null;
				const hint = go ? null : el(doc, 'span', { className: 'field-hint generate-incomplete-hint', text: (target && target.hint) || COPY.incompleteNoTarget });
				// Under its section's heading a part is named by itself; the
				// button's name keeps the section for a list of buttons.
				const shown = name === String(part.section || '').trim() && part.part ? part.part : part.label;
				section.items.push(el(doc, 'li', { className: 'generate-incomplete-item' }, [el(doc, 'span', { className: 'generate-incomplete-label', text: shown }), go, hint]));
			});
			const summary = el(doc, 'summary', { text: COPY.incompleteSummary(state.incomplete.length, open) });
			const details = el(doc, 'details', { className: 'generate-incomplete-list' }, [
				summary,
				el(doc, 'p', { className: 'field-hint', text: COPY.incompleteHint }),
				...sections.flatMap((section, number) => {
					const headingId = `${ids.heading}-incomplete-${number}`;
					return [
						el(doc, 'h3', { className: 'generate-incomplete-section', id: headingId, text: section.name }),
						el(doc, 'ul', { className: 'generate-incomplete-items', 'aria-labelledby': headingId }, section.items),
					];
				}),
			]);
			if (open) details.setAttribute('open', '');
			details.addEventListener('toggle', () => { summary.textContent = COPY.incompleteSummary(state.incomplete.length, details.open); });
			return el(doc, 'div', { className: 'banner is-warning generate-report-incomplete', role: 'note' }, [
				bannerIcon('warning'),
				el(doc, 'div', { className: 'banner-body' }, [details]),
			]);
		}

		// The dialog closes and the Workbench takes focus to the field. The
		// status line names where generating the report continues from.
		function goToPart(index) {
			const target = partTarget(state.incomplete[index]);
			if (!target || typeof target.go !== 'function') return;
			stopAi();
			dismiss();
			target.go();
			if (typeof options.status === 'function') options.status(COPY.incompleteNext);
		}

		// The step after the report, from script.js: { name, go } while it
		// still needs work, else null.
		function nextStep() {
			try {
				const step = typeof options.nextStep === 'function' ? options.nextStep() : null;
				return step && step.name && typeof step.go === 'function' ? step : null;
			} catch (error) {
				return null;
			}
		}

		function goToNextStep() {
			const step = state.next;
			if (!step) return;
			stopAi();
			dismiss();
			step.go();
		}

		function saveMapping() {
			if (!store || !state.record || !state.kept) return;
			store.setMapping(state.mapping);
		}

		function bannerIcon(name) {
			const holder = doc.createElement('span');
			holder.innerHTML = WorkbenchUtils.icon(name);
			return holder.firstElementChild;
		}

		function bannerText(message) {
			const line = doc.createElement('p');
			line.innerHTML = FettlePicker.bannerTextHTML(message);
			return line;
		}

		function calloutNodes() {
			const nodes = [];
			const decisions = options.criterionDecisions?.() || [];
			if (decisions.length) {
				nodes.push(el(doc, 'div', { className: 'banner is-warning generate-decisions', role: 'note' }, [
					bannerIcon('warning'),
					el(doc, 'div', { className: 'banner-body' }, [
						bannerText(COPY.decisionsTitle),
						el(doc, 'ul', {}, decisions.map(row => el(doc, 'li', { text: `${row.name} – ${row.decisionText}` }))),
					]),
				]));
			}
			const incomplete = incompleteNode(state.incompleteOpen);
			if (incomplete) nodes.push(incomplete);
			if (state.rejected) {
				const list = el(doc, 'ul', {}, state.rejected.errors.map(error => el(doc, 'li', { text: error.message })));
				nodes.push(el(doc, 'div', { className: 'banner is-fail generate-template-problems', role: 'alert' }, [
					bannerIcon('fail'),
					el(doc, 'div', { className: 'banner-body' }, [
						bannerText(COPY.templateRejected(state.rejected.name)),
						list,
						el(doc, 'p', { text: COPY.templateRejectedAction }),
					]),
				]));
			}
			const notes = [];
			if (state.record && !state.kept) notes.push(COPY.templateNotKept);
			const warnings = state.result ? state.result.warnings.map(warning => warning.message) : [];
			if (notes.length || warnings.length) {
				nodes.push(el(doc, 'div', { className: 'banner is-warning generate-template-notes', role: 'note' }, [
					bannerIcon('warning'),
					el(doc, 'div', { className: 'banner-body' }, [
						...notes.map(bannerText),
						warnings.length ? bannerText(COPY.templateNotes) : null,
						warnings.length ? el(doc, 'ul', {}, warnings.map(text => el(doc, 'li', { text }))) : null,
					]),
				]));
			}
			return nodes;
		}

		// The marker beside a choice an AI suggestion filled in, naming the
		// choice it replaced where it changed one.
		function aiMarker(changed, wasLabel) {
			return el(doc, 'span', { className: 'provenance-note ai-suggestion-marker', text: changed ? aiCopy.markerWas(wasLabel) : aiCopy.marker });
		}

		function placementLabel(placement, labels) {
			if (!placement || placement.mode !== 'replace') return COPY.placementEnd;
			return (labels && labels.get(Number(placement.paragraph))) || COPY.placementReplace(preview(placement.text));
		}

		function fieldValueLabel(id) {
			const option = parts.check.FIELDS.find(field => field.id === id);
			return option ? option.label : COPY.fieldBlank;
		}

		function aiIcon() {
			const holder = el(doc, 'span');
			holder.innerHTML = String(templateAi.icon || '');
			return holder.firstElementChild || null;
		}

		// The AI trigger and its outcome, or the suggestions awaiting a
		// decision, above the choices they govern.
		function aiNodes() {
			if (!aiOffered()) return [];
			if (aiPending()) {
				const flagId = `generate-template-ai-flag-${dialogCount}`;
				const headingId = `generate-template-ai-heading-${dialogCount}`;
				const flag = el(doc, 'p', { className: 'provenance-note ai-draft-flag', id: flagId }, [aiIcon()]);
				flag.appendChild(doc.createTextNode(aiCopy.flag));
				return [el(doc, 'div', { className: 'ai-surface ai-proposal generate-template-ai', role: 'group', 'aria-labelledby': `${flagId} ${headingId}`, tabindex: '-1' }, [
					flag,
					el(doc, 'h3', { className: 'heading-md ai-proposal-heading', id: headingId, text: aiCopy.heading }),
					el(doc, 'p', { text: aiCopy.intro }),
					state.ai.leftOut ? el(doc, 'p', { className: 'field-hint', text: aiCopy.leftOut(state.ai.leftOut) }) : null,
					el(doc, 'div', { className: 'ai-proposal-actions' }, [
						el(doc, 'button', { type: 'button', className: 'btn btn-secondary btn-sm', 'data-act': 'ai-keep', text: aiCopy.keep }),
						el(doc, 'button', { type: 'button', className: 'btn btn-secondary btn-sm', 'data-act': 'ai-discard', text: aiCopy.discard }),
					]),
				])];
			}
			const busy = state.ai.status === 'working';
			const trigger = el(doc, 'button', {
				type: 'button',
				className: 'btn btn-secondary btn-sm ai-trigger ai-action-btn',
				'data-act': 'ai-suggest',
				'aria-busy': busy ? 'true' : null,
				'aria-disabled': busy || state.busy || state.checking ? 'true' : null,
			}, [aiIcon()]);
			trigger.appendChild(doc.createTextNode(busy ? aiCopy.busy : aiCopy.action));
			const nodes = [el(doc, 'p', { className: 'ai-action-slot' }, [
				trigger,
				busy ? doc.createTextNode(' ') : null,
				busy ? el(doc, 'button', { type: 'button', className: 'btn btn-secondary btn-sm ai-cancel', 'data-act': 'ai-cancel', text: aiCopy.cancel }) : null,
			])];
			// The outcome sits under the trigger, where the suggestions were, so
			// keeping them is confirmed in view rather than below the choices.
			if (state.ai.status === 'error' || state.ai.status === 'empty' || state.ai.status === 'kept') {
				nodes.push(el(doc, 'p', {
					className: `ai-proposal-status${state.ai.status === 'error' ? ' ai-proposal-error' : ''}`,
					role: 'status',
					'aria-live': 'polite',
					text: state.ai.status === 'error' ? state.ai.error : state.ai.status === 'kept' ? aiCopy.kept : aiCopy.nothing,
				}));
			}
			return nodes;
		}

		function mappingNode() {
			if (!state.record || !state.result) return null;
			const result = state.result;
			const groups = [];
			// While suggestions await a decision the choices show them; the
			// mapping in use changes only when they are kept.
			const shown = aiPending() ? state.ai.mapping : state.mapping;
			const marked = aiPending() ? state.ai.marked : null;
			const markLabel = (label, key, changed, wasLabel) => {
				if (marked && marked.has(key)) {
					label.appendChild(doc.createTextNode(' '));
					label.appendChild(aiMarker(changed, wasLabel));
				}
				return label;
			};
			const unmark = (label, key) => {
				if (!marked || !marked.has(key)) return;
				marked.delete(key);
				const marker = label.querySelector('.ai-suggestion-marker');
				if (marker) marker.parentNode.removeChild(marker);
			};
			if (result.needsPlacement) {
				const labels = placementLabels(result.paragraphs);
				const select = el(doc, 'select', { id: ids.placement, 'data-role': 'placement' }, [
					el(doc, 'option', { value: 'end', text: COPY.placementEnd }),
					...Array.from(labels, ([index, text]) => el(doc, 'option', { value: String(index), text })),
				]);
				select.value = shown.placement && shown.placement.mode === 'replace' ? String(shown.placement.paragraph) : 'end';
				const before = state.mapping.placement;
				const label = markLabel(el(doc, 'label', { for: ids.placement, text: COPY.placementLabel }), 'placement',
					placementLabel(before, labels) !== placementLabel(shown.placement, labels), placementLabel(before, labels));
				select.addEventListener('change', () => {
					const paragraph = select.value === 'end' ? null : result.paragraphs[Number(select.value)];
					const placement = paragraph ? { mode: 'replace', paragraph: paragraph.index, text: paragraph.text } : { mode: 'end' };
					if (aiPending()) {
						state.ai.mapping = Object.assign({}, state.ai.mapping, { placement });
						unmark(label, 'placement');
						return;
					}
					state.mapping = Object.assign({}, state.mapping, { placement });
					saveMapping();
				});
				groups.push(el(doc, 'div', { className: 'form-group' }, [label, select]));
			}
			result.ownFields.forEach((field, index) => {
				const id = ids.field(index);
				const select = el(doc, 'select', { id, 'data-role': 'field', 'data-field': field.name }, [
					el(doc, 'option', { value: '', text: COPY.fieldBlank }),
					...parts.check.FIELDS.map(option => el(doc, 'option', { value: option.id, text: option.label })),
				]);
				select.value = shown.fields[field.name] || '';
				const was = state.mapping.fields[field.name] || '';
				const label = markLabel(el(doc, 'label', { for: id, text: field.kind === 'control' ? COPY.controlLabel(field.name) : COPY.fieldLabel(field.name) }),
					`field:${field.name}`, was !== (shown.fields[field.name] || ''), fieldValueLabel(was));
				select.addEventListener('change', () => {
					if (aiPending()) {
						state.ai.mapping = Object.assign({}, state.ai.mapping, { fields: Object.assign({}, state.ai.mapping.fields, { [field.name]: select.value }) });
						unmark(label, `field:${field.name}`);
						return;
					}
					state.mapping = Object.assign({}, state.mapping, { fields: Object.assign({}, state.mapping.fields, { [field.name]: select.value }) });
					saveMapping();
				});
				groups.push(el(doc, 'div', { className: 'form-group' }, [label, select]));
			});
			if (!groups.length) return null;
			return el(doc, 'details', { className: 'generate-template-mapping' }, [el(doc, 'summary', { text: COPY.mappingSummary }), ...aiNodes(), ...groups]);
		}

		function stopAi() {
			if (state.ai.controller) {
				try { state.ai.controller.abort(); } catch (error) { /* already settled */ }
			}
			state.ai = { status: 'idle' };
		}

		function focusAct(act) {
			const target = modal.querySelector(`[data-act="${act}"]`);
			if (target) target.focus();
		}

		/* Ask for suggestions, check each against the template's outline, and
		   show the ones that fit in the choices, marked, for the auditor to
		   keep, change or discard. */
		async function suggestWithAi() {
			if (!aiOffered() || state.ai.status === 'working') return;
			const Controller = view.AbortController || (typeof AbortController === 'function' ? AbortController : null);
			const controller = Controller ? new Controller() : null;
			state.ai = { status: 'working', controller };
			state.status = null;
			render();
			const result = state.result;
			const outline = TemplateAi.outline(result);
			const allowed = typeof templateAi.contextFields === 'function' ? templateAi.contextFields() : undefined;
			let answer;
			try {
				answer = await templateAi.complete(TemplateAi.request(outline, allowed), controller ? controller.signal : undefined);
			} catch (error) {
				answer = { ok: false, message: aiCopy.nothing };
			}
			// A request cancelled, or overtaken by another template, while it
			// ran has nothing to land on.
			if (state.ai.controller !== controller || state.result !== result) return;
			const active = doc.activeElement;
			const hadFocus = !!active && modal.contains(active) && ['ai-suggest', 'ai-cancel'].includes(active.getAttribute('data-act'));
			if (!answer || !answer.ok) {
				state.ai = answer && answer.aborted ? { status: 'idle' } : { status: 'error', error: String((answer && answer.message) || '') };
				render();
				if (hadFocus) focusAct('ai-suggest');
				return;
			}
			const checked = TemplateAi.verify(answer.data, outline, result);
			const marked = new Set();
			const mapping = { placement: state.mapping.placement, fields: Object.assign({}, state.mapping.fields) };
			if (checked && checked.placement && result.needsPlacement) {
				mapping.placement = checked.placement;
				marked.add('placement');
			}
			Object.keys((checked && checked.fields) || {}).forEach(name => {
				if (!Object.prototype.hasOwnProperty.call(mapping.fields, name)) return;
				// A suggestion to leave a field blank that is already blank
				// suggests nothing, so it carries no marker.
				if (!checked.fields[name] && !mapping.fields[name]) return;
				mapping.fields[name] = checked.fields[name];
				marked.add(`field:${name}`);
			});
			if (!marked.size) {
				state.ai = { status: 'empty' };
				render();
				if (hadFocus) focusAct('ai-suggest');
				return;
			}
			state.ai = { status: 'offered', mapping: parts.check.normaliseMapping(mapping, result), marked, leftOut: checked.discarded };
			render();
			const details = modal.querySelector('details.generate-template-mapping');
			if (details) details.setAttribute('open', '');
			const frame = modal.querySelector('.generate-template-ai');
			if (frame && hadFocus) frame.focus();
		}

		function keepAiSuggestions() {
			if (!aiPending()) return;
			state.mapping = parts.check.normaliseMapping(state.ai.mapping, state.result);
			state.ai = { status: 'kept' };
			saveMapping();
			state.status = null;
			render();
			focusAct('generate');
		}

		function discardAiSuggestions() {
			if (!aiPending()) return;
			state.ai = { status: 'idle' };
			state.status = { text: aiCopy.discarded, failed: false, note: true };
			render();
			focusAct('ai-suggest');
		}

		// Draft or Final, each with the version it gives, from script.js; null
		// where the report's version says neither.
		const readVersion = () => {
			state.version = typeof options.versionChoice === 'function' ? options.versionChoice() : null;
		};

		function versionNode() {
			if (!state.version) return null;
			const group = el(doc, 'div', { className: 'generate-version', role: 'radiogroup', 'aria-label': COPY.versionLabel });
			const card = (value, name) => FettlePicker.optionCardHTML({
				name: `generate-version-${dialogCount}`, value, checked: state.version.isFinal === (value === 'final'),
				disabled: state.busy, inputAttrs: `data-act="version-${value}"`, nameHTML: name, note: state.version[value],
			});
			group.innerHTML = card('draft', COPY.versionDraft) + card('final', COPY.versionFinal);
			group.addEventListener('change', event => {
				state.version.isFinal = event.target.value === 'final';
				options.chooseFinal(state.version.isFinal);
			});
			return group;
		}

		function render() {
			const focusedAct = doc.activeElement && overlay.contains(doc.activeElement) ? doc.activeElement.getAttribute('data-act') : null;
			const mappingOpen = !!modal.querySelector('details.generate-template-mapping[open]');
			const shownList = modal.querySelector('details.generate-incomplete-list');
			if (shownList) state.incompleteOpen = shownList.open;
			while (modal.firstChild) modal.removeChild(modal.firstChild);

			const templateName = state.record ? state.record.name : COPY.defaultTemplateName;
			const templateLine = el(doc, 'p', { className: 'generate-template-line' }, [
				doc.createTextNode(`${COPY.templateLabel} `),
				el(doc, 'strong', { text: templateName }),
				state.record && state.kept ? doc.createTextNode(` ${COPY.templateKept}`) : null,
			]);
			const templateActions = el(doc, 'div', { className: 'generate-template-actions' }, [
				el(doc, 'button', { type: 'button', className: 'btn btn-sm btn-secondary', 'data-act': 'choose-template', disabled: state.busy || state.checking, text: state.record ? COPY.replaceTemplate : COPY.chooseTemplate }),
				state.record ? el(doc, 'button', { type: 'button', className: 'btn btn-sm btn-secondary', 'data-act': 'remove-template', disabled: state.busy || state.checking, text: COPY.removeTemplate }) : null,
				fileInput,
			]);
			const mapping = mappingNode();
			if (mapping && mappingOpen) mapping.setAttribute('open', '');
			const status = el(doc, 'p', { className: 'generate-report-status', id: ids.status, role: 'status', 'aria-live': 'polite' });
			if (state.checking) status.textContent = COPY.templateChecking;
			else if (aiPending()) status.textContent = aiCopy.pending;
			else if (state.status && !state.status.failed) status.textContent = state.status.text;
			const failure = state.status && state.status.failed
				? el(doc, 'div', { className: 'banner is-fail generate-report-failure', role: 'alert' }, [bannerIcon('fail'), el(doc, 'div', { className: 'banner-body' }, [bannerText(state.status.text)])])
				: null;
			const generated = !!(state.status && !state.status.failed && !state.status.note && !state.busy);
			// After a report is written the outcome leads the dialog, with the
			// way on to the next step under it.
			const next = generated ? state.next : null;
			const outcome = generated
				? el(doc, 'div', { className: 'generate-report-outcome' }, [
					status,
					next ? el(doc, 'p', { className: 'generate-report-next' }, [
						el(doc, 'button', { type: 'button', className: 'btn btn-secondary', 'data-act': 'next-step', 'aria-describedby': ids.status, text: COPY.nextStep(next.name) }),
					]) : null,
				])
				: null;
			const actions = el(doc, 'div', { className: 'modal-actions' }, [
				el(doc, 'button', { type: 'button', className: 'btn btn-secondary', 'data-act': 'close', 'aria-describedby': generated ? ids.status : null, text: generated ? COPY.closeLabel : COPY.cancelLabel }),
				el(doc, 'button', {
					type: 'button',
					className: 'btn btn-primary',
					'data-act': 'generate',
					disabled: state.busy || state.checking || aiPending(),
					'aria-describedby': aiPending() ? ids.status : null,
					text: COPY.generateLabel,
				}),
			]);

			[
				el(doc, 'h2', { id: ids.heading, text: COPY.dialogHeading }),
				outcome,
				...calloutNodes(),
				versionNode(),
				templateLine,
				state.record ? null : el(doc, 'p', { className: 'field-hint', text: COPY.localTemplate }),
				templateActions,
				mapping,
				failure,
				outcome ? null : status,
				actions,
			].filter(Boolean).forEach(node => modal.appendChild(node));

			if (focusedAct) {
				const again = modal.querySelector(`[data-act="${focusedAct}"]`)
					|| (focusedAct === 'ai-cancel' ? modal.querySelector('[data-act="ai-suggest"]') : null);
				if (again && !again.disabled) again.focus();
				else {
					const fallback = modal.querySelector('[data-act="generate"]:not([disabled])') || modal.querySelector('[data-act="close"]');
					if (fallback) fallback.focus();
				}
			}
		}

		async function chooseTemplate(file) {
			if (!file) return;
			stopAi();
			state.checking = true;
			state.status = null;
			render();
			await nextTurn(view);
			let bytes = null;
			try {
				bytes = await readFile(file);
			} catch (error) {
				bytes = null;
			}
			const name = String(file.name || 'template.docx');
			const audit = await currentDocument();
			const outcome = await KeyCheck.settle(() => keepTemplate(view, store, { name, bytes }, audit), name);
			state.checking = false;
			if (!outcome.ok) {
				state.rejected = { name: nameToShow(name), errors: outcome.errors };
				render();
				return;
			}
			state.record = outcome.record;
			state.result = outcome.result;
			state.mapping = outcome.mapping;
			state.kept = outcome.kept;
			state.rejected = null;
			await countIncomplete();
			render();
		}

		async function removeTemplate() {
			stopAi();
			if (store) await store.remove();
			state.record = null;
			state.result = null;
			state.mapping = null;
			state.kept = true;
			state.rejected = null;
			state.status = null;
			await countIncomplete();
			render();
			const choose = modal.querySelector('[data-act="choose-template"]');
			if (choose) choose.focus();
		}

		async function generate() {
			state.busy = true;
			state.status = { text: COPY.statusGenerating, failed: false };
			render();
			const progress = modal.querySelector('.generate-report-status');
			if (progress) progress.textContent = COPY.statusGenerating;
			await nextTurn(view);
			const organisation = state.record ? { bytes: state.record.bytes, mapping: state.mapping, result: state.result } : null;
			try {
				const auditDocument = typeof options.buildDocument === 'function' ? await options.buildDocument() : null;
				const built = buildReport(parts, await convertImages(view, parts, auditDocument), organisation);
				downloadDocument(view, built.bytes, `${built.fileStem}.docx`);
				const left = (built.images.skipped || 0) + (built.images.failed || 0);
				const unfilled = built.unfilledFields || [];
				const fixable = unfilled.some(field => field.mapped);
				const text = [left ? COPY.statusDoneSkipped(left) : COPY.statusDone];
				// The host records what the report issued, such as its
				// version, and may name it on the status line.
				const issued = typeof options.reportGenerated === 'function' ? options.reportGenerated() : '';
				if (issued) text.push(issued);
				readVersion();
				if (unfilled.length) {
					text.push(COPY.statusUnfilled(unfilled.map(field => (field.kind === 'control' ? COPY.controlLabel(field.name) : COPY.fieldLabel(field.name)))));
					if (fixable) text.push(COPY.statusUnfilledAction(unfilled.length));
				}
				state.status = { text: text.join(' '), failed: false, unfilled: fixable };
				// The list has done its work once the report is written, so it
				// closes and the outcome stays in view.
				state.incompleteOpen = false;
				const listShown = modal.querySelector('details.generate-incomplete-list');
				if (listShown) listShown.open = false;
				state.next = nextStep();
			} catch (error) {
				if (view.console && typeof view.console.warn === 'function') view.console.warn('Word report generation failed:', error);
				const detail = String(error && error.message || '').trim();
				let message = COPY.failureMessage;
				if (error && error.code === 'unknown-report-kit') message = `${detail} ${COPY.failureMessage}`;
				else if (organisation && detail) message = COPY.failureTemplate(/[.!?]$/.test(detail) ? detail : `${detail}.`);
				state.status = { text: message, failed: true };
			}
			state.busy = false;
			render();
			// Fields left blank are filled in the mapping, so it opens and
			// takes focus; otherwise focus goes to the next step, else Close.
			const mappingSummary = state.status.unfilled ? modal.querySelector('details.generate-template-mapping > summary') : null;
			if (mappingSummary) {
				mappingSummary.parentNode.setAttribute('open', '');
				mappingSummary.setAttribute('aria-describedby', ids.status);
			}
			const done = mappingSummary
				|| modal.querySelector(state.status.failed ? '[data-act="generate"]' : '[data-act="next-step"]')
				|| modal.querySelector('[data-act="close"]');
			if (done) done.focus();
		}

		modal.addEventListener('click', event => {
			const button = event.target && event.target.closest ? event.target.closest('[data-act]') : null;
			if (!button || button.disabled) return;
			const act = button.getAttribute('data-act');
			if (act === 'close') { stopAi(); dismiss(); }
			else if (act === 'generate') generate();
			else if (act === 'next-step') goToNextStep();
			else if (act === 'ai-suggest') { if (button.getAttribute('aria-disabled') !== 'true') suggestWithAi(); }
			else if (act === 'ai-cancel') { stopAi(); render(); focusAct('ai-suggest'); }
			else if (act === 'ai-keep') keepAiSuggestions();
			else if (act === 'ai-discard') discardAiSuggestions();
			else if (act === 'remove-template') removeTemplate();
			else if (act === 'incomplete-go') goToPart(Number(button.getAttribute('data-index')));
			else if (act === 'choose-template') {
				fileInput.value = '';
				fileInput.click();
			}
		});
		fileInput.addEventListener('change', () => {
			const file = fileInput.files && fileInput.files[0];
			chooseTemplate(file).then(() => {
				const choose = modal.querySelector('[data-act="choose-template"]');
				if (choose) choose.focus();
			});
		});

		await countIncomplete();
		readVersion();
		render();
		doc.body.appendChild(overlay);
		if (typeof options.openModal === 'function') options.openModal(overlay, '[data-act="generate"]');
		return overlay;
	}

	/* The Word accessibility statement, from the statement section's
	   actions. Resolves to { ok, message }: the line the section shows, or
	   null when a notice already said what went wrong. */
	async function runStatement(context) {
		const options = context || {};
		const view = options.window;
		const parts = engine(view);
		if (!parts || !isAvailable(view)) return { ok: false, message: null };
		const notice = message => {
			if (typeof options.notice === 'function') options.notice({ heading: COPY.statementFailureHeading, message });
		};
		try {
			const auditDocument = typeof options.buildDocument === 'function' ? await options.buildDocument() : null;
			if (!hasStatementData(auditDocument)) {
				notice(COPY.statementDataMessage);
				return { ok: false, message: null };
			}
			const built = buildStatement(parts, auditDocument);
			downloadDocument(view, built.bytes, `${built.fileStem}.docx`);
			return { ok: true, message: COPY.statementDone };
		} catch (error) {
			if (view.console && typeof view.console.warn === 'function') view.console.warn('Word statement generation failed:', error);
			notice(COPY.statementFailureMessage);
			return { ok: false, message: null };
		}
	}

	return Object.freeze({
		MENU_BUTTON_ID,
		COPY,
		isAvailable,
		hasStatementData,
		buildReport,
		incompleteParts,
		incompletePartsFor,
		reportSkeletonFor,
		buildStatement,
		convertImages,
		documentEngine,
		downloadDocument,
		el,
		keepTemplate,
		openDialog,
		placementLabels,
		readFile,
		runStatement,
	});
}));
