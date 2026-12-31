#!/usr/bin/env node
/* Writes the Word accessibility report for one audit export, without Python.

   Usage:
     node tools/generate-report.js <export.json> [output.docx | output folder]
       [--generation-date YYYY-MM-DD] [--kit twelve-area]
       [--template organisation-template.docx [--mapping mapping.json]]
     node tools/generate-report.js --version

   Without an output, the report goes to report-kit/generated-reports/. A
   generation manifest is written next to the report.

   --kit (or --report-kit) names the report format, overriding the one the
   audit asks for. The shipped format is twelve-area; any other is read
   from the private overlay (tools/report-kit-loader.js), whose kit folder
   brings the format's contract, layout and tagged template.

   --template renders the report onto an organisation's own Word template.
   Mark where the report goes with a paragraph holding only {{@body}}, or
   with a block content control tagged auditpad:body. The template's styles,
   numbering, headers and footers are kept as they are.

   --mapping checks the template as the Workbench does and renders it under
   a mapping in the form the Workbench stores:
     { "placement": { "mode": "end" } | { "mode": "replace", "paragraph": n,
       "text": "..." }, "fields": { "<template field>": "<Auditpad value>" } }
   The placement is used only by a template with no body anchor; a template
   field left out of "fields" gets the value its name suggests.

   With --template, the manifest's organisationTemplate.unfilledFields
   lists the template fields the report left blank, and a summary line names
   them. Its organisationTemplate.notes lists, as { code, message }, the
   template check's notes on how the report looks in the template, the
   ones the Workbench's generate dialog shows, and each is written to
   stderr as a "Note:" line. Without --mapping the check is run for its
   notes alone and refuses nothing; the writer's own refusals apply.

   The manifest's incomplete lists the parts of the report still to
   complete: each [to be completed] marker it prints and each required
   detail the audit is missing. When there are any, the output counts them
   and names each one. The report is written either way.

   Exit codes: 0 written; 1 usage, input or template problem; 2 an unreadable
   date, an unknown report format or an incomplete report template; 3 the
   report was written but its manifest was not. */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const runtime = require('./docx-runtime.js');
const auditSchema = require('../app/workbench-audit-schema.js');
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const kitLoader = require('./report-kit-loader.js');
const { version: REPORT_KIT_VERSION } = require(path.join(ROOT, 'report-kit', 'report-kit-version.json'));

// The report wording generate_report.py shares, and the lines only this
// command prints.
const COPY = Object.freeze(Object.assign({}, reportDocument.REPORT_COPY, {
	template_note: 'Note: {message}',
}));
const DEFAULT_OUTPUT_DIR = path.join(ROOT, 'report-kit', 'generated-reports');
const USAGE = 'Usage: node tools/generate-report.js <export.json> [output.docx | output folder] '
	+ '[--generation-date YYYY-MM-DD] [--kit twelve-area] [--template organisation-template.docx [--mapping mapping.json]]';

function parseArguments(argv) {
	const options = { positional: [], generationDate: null, reportKit: null, template: null, mapping: null };
	const valued = { '--generation-date': 'generationDate', '--report-kit': 'reportKit', '--kit': 'reportKit', '--template': 'template', '--mapping': 'mapping' };
	for (let i = 0; i < argv.length; i++) {
		const argument = argv[i];
		const equals = argument.indexOf('=');
		const flag = equals > 0 ? argument.slice(0, equals) : argument;
		if (Object.prototype.hasOwnProperty.call(valued, flag)) {
			if (equals > 0) options[valued[flag]] = argument.slice(equals + 1);
			else if (i + 1 < argv.length) options[valued[flag]] = argv[++i];
			else options.positional.push(argument);
			continue;
		}
		options.positional.push(argument);
	}
	return options;
}

function error(message) {
	process.stderr.write(reportDocument.format(COPY.error_prefix, { message }) + '\n');
}

function resolveOutputPath(requested, stem) {
	let out = requested;
	if (out) {
		let isDirectory = false;
		try { isDirectory = fs.statSync(out).isDirectory(); } catch (e) { isDirectory = false; }
		if (isDirectory || !path.extname(out)) out = path.join(out, stem + '.docx');
	} else {
		out = path.join(DEFAULT_OUTPUT_DIR, stem + '.docx');
	}
	fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
	return out;
}

const manifestPath = output => output.slice(0, output.length - path.extname(output).length) + '.generation-manifest.json';

// Written beside the target and renamed into place, so a reader never sees
// half a file.
function writeAtomically(target, bytes) {
	const temporary = path.join(path.dirname(path.resolve(target)), `.${path.basename(target)}.${process.pid}.tmp`);
	try {
		fs.writeFileSync(temporary, bytes);
		fs.renameSync(temporary, target);
	} catch (problem) {
		try { fs.unlinkSync(temporary); } catch (e) { /* already gone */ }
		throw problem;
	}
}

// Labels a field as the Workbench's mapping list does.
const fieldLabel = field => (field.kind === 'control' ? `${field.name} (content control)` : `{{${field.name}}}`);
const unfilledSummary = fields => `Template field${fields.length === 1 ? '' : 's'} left blank: ${fields.map(fieldLabel).join(', ')}.`;

const manifestText = manifest => JSON.stringify(manifest, null, 2) + '\n';

// The manifest names a template inside the repository by its repository
// path, and one outside it, as an overlay's, by its file name.
function templateName(templatePath) {
	const relative = path.relative(ROOT, templatePath);
	return relative.startsWith('..') || path.isAbsolute(relative) ? path.basename(templatePath) : relative.split(path.sep).join('/');
}

function main(argv) {
	if (argv.length === 1 && argv[0] === '--version') {
		process.stdout.write(`Auditpad Report Kit ${REPORT_KIT_VERSION}\n`);
		return 0;
	}
	const options = parseArguments(argv);
	if (!options.positional.length || (options.mapping && !options.template)) {
		process.stdout.write(USAGE + '\n');
		return 1;
	}
	if (options.generationDate != null && !reportDocument.parseReportDate(options.generationDate)) {
		error(reportDocument.format(COPY.generation_date_unreadable, { value: options.generationDate }));
		process.stderr.write(COPY.generation_date_format + '\n');
		return 2;
	}

	const inputPath = options.positional[0];
	let data;
	try {
		data = JSON.parse(fs.readFileSync(inputPath, 'utf8').replace(/^\ufeff/, ''));
	} catch (problem) {
		error(`The audit export could not be read: ${problem.message}`);
		return 1;
	}

	const review = auditSchema.reviewChecklist(data?.checklist);
	if (review.length) {
		error(`Workbench could not recognise the answers for ${review.join(', ')}. Review these checks and export the audit again.`);
		return 1;
	}

	// The format: the one asked for, else the audit's own, else the shipped
	// one. Its tagged template carries the report's fixed text.
	const preferences = data && typeof data.preferences === 'object' && data.preferences ? data.preferences : {};
	const kitId = String(options.reportKit || preferences.reportKit || '').trim();
	let loadedKit;
	try {
		loadedKit = kitLoader.loadKit(kitId);
	} catch (problem) {
		error(problem.message);
		process.stderr.write(COPY.report_not_written + '\n');
		return 2;
	}
	if (!loadedKit) {
		let choices = [reportDocument.KIT_ID];
		try { choices = kitLoader.availableKitIds(); } catch (problem) { /* the shipped format is always there */ }
		error(`${reportDocument.format(COPY.unknown_report_kit, { name: kitId })} ${reportDocument.format(COPY.report_kit_choices, { choices: choices.join(', ') })}`);
		process.stderr.write(COPY.report_not_written + '\n');
		return 2;
	}

	const libraries = runtime.loadLibraries();
	const writer = runtime.loadWriter();
	const tagged = loadedKit.templateBytes;
	let templateBytes;
	if (options.template) {
		try {
			templateBytes = fs.readFileSync(options.template);
		} catch (problem) {
			error(`The template could not be read: ${problem.message}`);
			return 1;
		}
	} else {
		// A format's own template saved as Strict Open XML is refused as an
		// organisation's template is, with the change to make in Word.
		try {
			templateBytes = writer.bodyOnlyTemplate(tagged, { libraries });
		} catch (problem) {
			if (!problem || problem.message !== writer.COPY.strictFormat) throw problem;
			error(problem.message);
			process.stderr.write(COPY.report_not_written + '\n');
			return 1;
		}
	}
	let mapping = null;
	if (options.mapping) {
		try {
			mapping = JSON.parse(fs.readFileSync(options.mapping, 'utf8').replace(/^\ufeff/, ''));
		} catch (problem) {
			error(`The mapping could not be read: ${problem.message}`);
			return 1;
		}
	}

	const pd = data && typeof data.projectDetails === 'object' && data.projectDetails ? data.projectDetails : {};
	const dates = reportDocument.resolveReportDates(data || {}, options.generationDate);
	const outputPath = resolveOutputPath(options.positional[1], reportDocument.reportFilenameStem(pd['project-title'], reportDocument.reportFilenameDate(data, dates)));
	const emptyImages = () => ({ requested: 0, inserted: 0, skipped: 0, failed: 0, outcomes: [] });

	let composed;
	try {
		composed = reportDocument.compose(data, {
			skeleton: writer.readSkeleton(tagged, { libraries }),
			fieldNames: writer.templateFieldNames(tagged, { libraries }),
			templateName: templateName(loadedKit.templatePath),
			generationDate: options.generationDate,
			kit: loadedKit.kit,
			// An organisation's template carries its own format, which the
			// WCAG-EM method record must not alter.
			organisation: !!options.template,
		});
	} catch (problem) {
		if (problem.code === 'unknown-report-kit') {
			error(problem.message);
			process.stderr.write(COPY.report_not_written + '\n');
			return 2;
		}
		if (problem.code === 'template-validation-failed') {
			const failure = {
				schemaVersion: 1,
				status: 'failed',
				input: path.resolve(inputPath),
				output: path.resolve(outputPath),
				templateValidation: problem.validation,
				readiness: problem.readiness,
				images: emptyImages(),
			};
			const failurePath = manifestPath(outputPath);
			let written = true;
			try {
				writeAtomically(failurePath, manifestText(failure));
			} catch (problem2) {
				written = false;
				process.stderr.write(reportDocument.format(COPY.validation_manifest_failed, { error: problem2.message || problem2.name }) + '\n');
			}
			error(COPY.template_validation_failed);
			problem.validation.errors.forEach(item => process.stderr.write(reportDocument.format(COPY.template_problem, { message: item.message }) + '\n'));
			process.stderr.write(COPY.template_validation_action + '\n');
			process.stderr.write(COPY.report_not_written + '\n');
			process.stderr.write(manifestText(failure));
			if (written) process.stderr.write(reportDocument.format(COPY.manifest_written, { path: failurePath }) + '\n');
			return 2;
		}
		if (problem.message === writer.COPY.strictFormat) {
			error(problem.message);
			process.stderr.write(COPY.report_not_written + '\n');
			return 1;
		}
		throw problem;
	}

	const templateCheck = require(path.join(ROOT, 'app', 'report-template-check.js'));
	const checkTemplate = () => templateCheck.check(templateBytes, {
		libraries,
		fettleFieldNames: templateCheck.reportFieldNames(loadedKit.kit.layout),
	});
	let rendered;
	let appliedMapping = null;
	let unfilled = [];
	let notes = [];
	try {
		if (mapping) {
			const result = checkTemplate();
			if (result.status !== 'ready') {
				error('The template cannot be used:');
				result.errors.forEach(item => process.stderr.write(reportDocument.format(COPY.template_problem, { message: item.message }) + '\n'));
				process.stderr.write(COPY.report_not_written + '\n');
				return 1;
			}
			const prepared = templateCheck.prepare(templateBytes, mapping, composed, result, { libraries });
			appliedMapping = prepared.mapping;
			rendered = writer.render(prepared.templateBytes, prepared.model, { libraries });
			unfilled = templateCheck.unfilledFields(result, prepared.model, rendered.missingFields);
			notes = result.warnings;
		} else {
			rendered = writer.render(templateBytes, composed.model, { libraries });
			if (options.template) {
				// The writer has taken the template, so the check gives only
				// its notes. With no mapping, the template's own fields are
				// known only as the ones the writer found no value for.
				notes = checkTemplate().warnings;
				unfilled = templateCheck.unfilledFields(null, composed.model, rendered.missingFields);
			}
		}
	} catch (problem) {
		error(problem.message);
		process.stderr.write(COPY.report_not_written + '\n');
		return 1;
	}
	writeAtomically(outputPath, rendered.bytes);
	notes.forEach(note => process.stderr.write(reportDocument.format(COPY.template_note, { message: note.message }) + '\n'));

	const images = composed.images;
	const manifest = {
		schemaVersion: 1,
		status: images.skipped || images.failed ? 'completed-with-warnings' : 'completed',
		input: path.resolve(inputPath),
		output: path.resolve(outputPath),
		dates: composed.dates,
		templateValidation: composed.templateValidation,
		readiness: composed.readiness,
		images,
		metadata: composed.metadata,
		incomplete: {
			count: composed.incomplete.length,
			parts: composed.incomplete.map(part => ({ section: part.section, part: part.part, label: part.label, marker: part.marker })),
		},
	};
	if (options.template) {
		manifest.organisationTemplate = {
			name: path.basename(options.template),
			missingFields: rendered.missingFields,
			unfilledFields: unfilled,
			notes: notes.map(note => ({ code: note.code, message: note.message })),
		};
		if (appliedMapping) manifest.organisationTemplate.mapping = appliedMapping;
	}
	const written = manifestPath(outputPath);
	try {
		writeAtomically(written, manifestText(manifest));
	} catch (problem) {
		process.stderr.write(reportDocument.format(COPY.manifest_failed, { error: problem.message || problem.name }) + '\n');
		process.stderr.write(manifestText(manifest));
		return 3;
	}
	process.stdout.write(reportDocument.format(COPY.report_written, { path: outputPath }) + '\n');
	process.stdout.write(reportDocument.format(COPY.image_summary, images) + '\n');
	process.stdout.write(reportDocument.format(COPY.readiness_summary, { status: COPY['readiness_status_' + composed.readiness.status] }) + '\n');
	if (unfilled.length) process.stdout.write(unfilledSummary(unfilled) + '\n');
	if (composed.incomplete.length) {
		const parts = reportDocument.COMPLETION_PARTS;
		process.stdout.write(parts.summaryLine(composed.incomplete.length) + '\n');
		composed.incomplete.forEach(part => process.stdout.write(parts.itemLine(part.label) + '\n'));
	}
	process.stdout.write(reportDocument.format(COPY.manifest_written, { path: written }) + '\n');
	return 0;
}

if (require.main === module) {
	process.exitCode = main(process.argv.slice(2));
}

module.exports = { main, parseArguments, resolveOutputPath };
