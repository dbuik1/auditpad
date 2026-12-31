/* Smoke test: the Node report command line (tools/generate-report.js)
   answers like report-kit/generate_report.py: the same exit codes, output
   locations, messages and generation manifest. It also renders an invented
   organisation template under a mapping in the stored form (--mapping),
   and names the template fields the report left blank in the manifest and
   a summary line. With or without a mapping, an organisation template's
   notes from the template check go to stderr, one line each, and into the
   manifest, leaving stdout and the exit code as they are. It also counts
   and names the parts of the report still to complete, which the Python
   generator does not.
   Run: node tests/js/smoke_generate_report_cli.js */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const CLI = path.join(ROOT, 'tools', 'generate-report.js');
const AUDIT = path.join(ROOT, 'tests', 'fixtures', 'sample-interface-audit.json');
const cli = require(CLI);
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const templateCheck = require(path.join(ROOT, 'app', 'report-template-check.js'));
const templates = require('./helpers/invented-templates');
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const writer = require(path.join(ROOT, 'app', 'report-docx-writer.js'));
const { orderedIn } = require('./helpers/ordering');

// The command prints from the report copy it shares with generate_report.py,
// so the expected lines are built from that copy.
const COPY = reportDocument.REPORT_COPY;
const PARTS = reportDocument.COMPLETION_PARTS;
const say = (key, values) => reportDocument.format(COPY[key], values || {});
const errorLine = message => `${say('error_prefix', { message })}\n`;
// The words of a message that come before its first placeholder.
const lead = template => template.split('{')[0];

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-report-cli-'));
// An empty overlay, so the command offers the shipped format alone
// whatever overlay this checkout carries.
const emptyOverlay = path.join(tmp, 'empty-overlay');
fs.mkdirSync(emptyOverlay);
// Each note is printed on a line of its own, in order, and nothing else.
const notesPrinted = (stderr, notes) => {
	const printed = stderr.split('\n');
	return printed.pop() === '' && printed.length === notes.length && printed.every((line, i) => line.endsWith(notes[i].message));
};
const run = args => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 300000, env: Object.assign({}, process.env, { FETTLE_OVERLAY: emptyOverlay }) });

try {
	const parsed = cli.parseArguments(['in.json', '--generation-date=2026-03-14', 'out', '--report-kit', 'twelve-area', '--template', 'house.docx', '--mapping=map.json']);
	check('options are read in either spelling, wherever they fall',
		parsed.positional.join('|') === 'in.json|out' && parsed.generationDate === '2026-03-14'
		&& parsed.reportKit === 'twelve-area' && parsed.template === 'house.docx' && parsed.mapping === 'map.json');
	check('--kit names the report format as --report-kit does',
		cli.parseArguments(['in.json', '--kit', 'example-sections']).reportKit === 'example-sections'
		&& cli.parseArguments(['in.json', '--kit=example-sections']).reportKit === 'example-sections');

	const usage = run([]);
	check('with no export, the usage is shown and the exit code is 1', usage.status === 1 && usage.stdout.includes('tools/generate-report.js'));

	const badDate = run([AUDIT, path.join(tmp, 'x.docx'), '--generation-date', 'someday']);
	check('an unreadable generation date stops with exit code 2 and the format to use',
		badDate.status === 2 && badDate.stderr === `${errorLine(say('generation_date_unreadable', { value: 'someday' }))}${COPY.generation_date_format}\n`
		&& !fs.existsSync(path.join(tmp, 'x.docx')));

	const badKit = run([AUDIT, path.join(tmp, 'x.docx'), '--report-kit', 'invented-kit']);
	check('an unknown report format stops with exit code 2 and writes nothing',
		badKit.status === 2 && badKit.stderr.endsWith(`${errorLine(`${say('unknown_report_kit', { name: 'invented-kit' })} ${say('report_kit_choices', { choices: 'twelve-area' })}`)}${COPY.report_not_written}\n`)
		&& !fs.existsSync(path.join(tmp, 'x.docx')));

	const missing = run([path.join(tmp, 'absent.json')]);
	check('an export that cannot be read stops with exit code 1', missing.status === 1 && missing.stderr.startsWith(lead(COPY.error_prefix)));

	const folder = path.join(tmp, 'reports');
	const written = run([AUDIT, folder, '--generation-date', '2026-03-14']);
	const expected = path.join(folder, 'Example Council Sample Service Accessibility Evaluation Report 14.03.2026.docx');
	check('a folder output gets the report\'s own file name, and the folder is created',
		written.status === 0 && fs.existsSync(expected), written.stdout + written.stderr);
	const lines = written.stdout.split('\n').filter(Boolean);
	const manifest = JSON.parse(fs.readFileSync(expected.replace(/\.docx$/, '.generation-manifest.json'), 'utf8'));
	check('the summary lines match the Python generator\'s',
		lines[0] === say('report_written', { path: expected })
		&& lines[1] === say('image_summary', { inserted: (manifest.images || {}).inserted, skipped: 0, failed: 0 })
		&& ['draft', 'review-ready', 'publication-ready'].map(status => say('readiness_summary', { status: COPY[`readiness_status_${status}`] })).includes(lines[2])
		&& lines[lines.length - 1] === say('manifest_written', { path: expected.replace(/\.docx$/, '.generation-manifest.json') }));
	// The parts still to complete are counted and named on the console and
	// in the manifest, between the readiness line and the manifest's path;
	// the Python generator does not list them.
	const incomplete = manifest.incomplete || {};
	const partLines = lines.slice(3, -1);
	check('the parts still to complete are counted and named in the output and the manifest',
		incomplete.count > 0 && incomplete.parts.length === incomplete.count
		&& partLines[0] === PARTS.summaryLine(incomplete.count)
		&& partLines.slice(1).join('\n') === incomplete.parts.map(part => PARTS.itemLine(part.label)).join('\n')
		&& incomplete.parts.every(part => part.label === PARTS.label(part.section, part.part) && typeof part.marker === 'boolean')
		&& incomplete.parts.some(part => part.label === PARTS.label(reportDocument.REPORT_TEXT.headings.documentControl, PARTS.version) && part.marker === true),
		JSON.stringify(partLines) + JSON.stringify(incomplete));
	check('the manifest records the run',
		manifest.schemaVersion === 1 && manifest.status === 'completed' && manifest.output === path.resolve(expected)
		&& manifest.dates.generationDate === '2026-03-14' && manifest.templateValidation.status === 'passed'
		&& manifest.metadata.title.includes('Example Council Sample Service'));
	check('a report on the format\'s own template prints no template notes and records no organisation template',
		written.stderr === '' && !Object.prototype.hasOwnProperty.call(manifest, 'organisationTemplate'), written.stderr);
	check('no temporary file is left beside the report',
		fs.readdirSync(folder).sort().join('|') === [path.basename(expected), path.basename(expected).replace(/\.docx$/, '.generation-manifest.json')].sort().join('|'));
	const repeat = run([AUDIT, path.join(tmp, 'repeat.docx'), '--generation-date', '2026-03-14']);
	check('the same export and date write the same bytes',
		repeat.status === 0 && Buffer.compare(fs.readFileSync(expected), fs.readFileSync(path.join(tmp, 'repeat.docx'))) === 0);

	// Node has no dependency-free WebP decoder, so the command line skips a
	// WebP screenshot and its manifest says how to fix it.
	const webpAudit = JSON.parse(fs.readFileSync(AUDIT, 'utf8'));
	webpAudit.findings[0].image = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
	const webpInput = path.join(tmp, 'webp-audit.json');
	fs.writeFileSync(webpInput, JSON.stringify(webpAudit));
	const webpOut = path.join(tmp, 'webp.docx');
	const webpRun = run([webpInput, webpOut, '--generation-date', '2026-03-14']);
	const webpManifest = fs.existsSync(webpOut) ? JSON.parse(fs.readFileSync(webpOut.replace(/\.docx$/, '.generation-manifest.json'), 'utf8')) : {};
	const webpOutcome = ((webpManifest.images || {}).outcomes || []).find(outcome => outcome.status === 'skipped') || {};
	check('a WebP screenshot is skipped by the command line, counted, and the manifest says to save it as PNG or JPEG',
		webpRun.status === 0 && webpRun.stdout.split('\n').includes(say('image_summary', { inserted: (webpManifest.images || {}).inserted, skipped: 1, failed: 0 }))
		&& webpManifest.status === 'completed-with-warnings'
		&& webpOutcome.message === say('image_unsupported', { format: 'image/webp' }),
		webpRun.stdout + webpRun.stderr + JSON.stringify(webpOutcome));

	const notWord = path.join(tmp, 'not-a-template.docx');
	fs.writeFileSync(notWord, 'plain text');
	const badTemplate = run([AUDIT, path.join(tmp, 'y.docx'), '--template', notWord]);
	check('a template that is not a Word document stops with exit code 1 and writes nothing',
		badTemplate.status === 1 && badTemplate.stderr.includes(lead(writer.COPY.templateUnreadable)) && !fs.existsSync(path.join(tmp, 'y.docx')));

	const house = path.join(tmp, 'house.docx');
	fs.writeFileSync(house, templates.houseTemplate());
	const libraries = runtime.loadLibraries();
	const result = templateCheck.check(fs.readFileSync(house), { libraries });
	const placeholder = result.paragraphs.find(paragraph => paragraph.text === templates.HOUSE.placeholder);
	const mappingFile = path.join(tmp, 'mapping.json');
	fs.writeFileSync(mappingFile, JSON.stringify({
		placement: { mode: 'replace', paragraph: placeholder.index, text: placeholder.text },
		fields: { client_name: 'organisation' },
	}));
	const mapped = path.join(tmp, 'mapped.docx');
	const mappedRun = run([AUDIT, mapped, '--generation-date', '2026-03-14', '--template', house, '--mapping', mappingFile]);
	check('--mapping renders an unanchored template with the body where the mapping places it',
		mappedRun.status === 0 && fs.existsSync(mapped), mappedRun.stdout + mappedRun.stderr);
	if (fs.existsSync(mapped)) {
		const documentXml = new libraries.PizZip(fs.readFileSync(mapped)).file('word/document.xml').asText();
		const text = documentXml.replace(/<[^>]+>/g, '');
		check('the placeholder paragraph is replaced and the closing note is kept after the report',
			!text.includes(templates.HOUSE.placeholder)
			&& orderedIn(text, reportDocument.REPORT_TEXT.headings.detailed, templates.HOUSE.closing) && !text.includes('{{'));
		const mappedManifest = JSON.parse(fs.readFileSync(mapped.replace(/\.docx$/, '.generation-manifest.json'), 'utf8'));
		const organisationTemplate = mappedManifest.organisationTemplate || {};
		check('the manifest records the template, the mapping it applied and the writer\'s missing fields',
			organisationTemplate.name === 'house.docx' && Array.isArray(organisationTemplate.missingFields)
			&& organisationTemplate.mapping && organisationTemplate.mapping.fields.client_name === 'organisation'
			&& organisationTemplate.mapping.placement.mode === 'replace', JSON.stringify(organisationTemplate));
		const unfilled = (organisationTemplate.unfilledFields || []).map(field => `${field.name}:${field.kind}:${field.mapped}`);
		check('the manifest names the template field the mapping left blank, as the Workbench does',
			JSON.stringify(unfilled) === JSON.stringify(['Reference:control:true']), JSON.stringify(organisationTemplate.unfilledFields));
		check('the summary names the blank field',
			mappedRun.stdout.split('\n').some(line => line.includes('Reference')), mappedRun.stdout);
		// The check's notes are the ones the Workbench's dialog lists for the
		// same template.
		const houseNotes = result.warnings.map(warning => ({ code: warning.code, message: warning.message }));
		check('the template check\'s notes go to stderr, one line each, and stdout carries none of them',
			houseNotes.length > 0 && notesPrinted(mappedRun.stderr, houseNotes)
			&& !mappedRun.stdout.includes('Note:'), mappedRun.stderr);
		check('the manifest records the same notes beside the template\'s fields',
			JSON.stringify(organisationTemplate.notes) === JSON.stringify(houseNotes), JSON.stringify(organisationTemplate.notes));
		const fullMapping = path.join(tmp, 'full-mapping.json');
		fs.writeFileSync(fullMapping, JSON.stringify({
			placement: { mode: 'replace', paragraph: placeholder.index, text: placeholder.text },
			fields: { client_name: 'organisation', Reference: 'report_title' },
		}));
		const full = path.join(tmp, 'full.docx');
		const fullRun = run([AUDIT, full, '--generation-date', '2026-03-14', '--template', house, '--mapping', fullMapping]);
		const fullManifest = fullRun.status === 0 ? JSON.parse(fs.readFileSync(full.replace(/\.docx$/, '.generation-manifest.json'), 'utf8')) : {};
		check('a mapping that fills every field records nothing left blank and prints no summary for it',
			fullRun.status === 0 && Array.isArray((fullManifest.organisationTemplate || {}).unfilledFields)
			&& fullManifest.organisationTemplate.unfilledFields.length === 0 && !/left blank/.test(fullRun.stdout), fullRun.stdout + fullRun.stderr);
		check('the mapped field takes the organisation the report names',
			text.includes(`Prepared for ${mappedManifest.metadata.author} on`), mappedManifest.metadata.author);
	}

	// Without a mapping the check gives only its notes; the writer alone
	// decides whether the template can be used.
	const anchored = path.join(tmp, 'anchored.docx');
	fs.writeFileSync(anchored, templates.makeTemplate({ body: templates.para('{{@body}}') }));
	const plainStyles = path.join(tmp, 'plain-styles.docx');
	fs.writeFileSync(plainStyles, templates.makeTemplate({
		body: templates.para('{{@body}}'),
		styles: text => text.replace(/<w:style [^>]*w:styleId="Heading[234]"[\s\S]*?<\/w:style>/g, ''),
	}));
	const plainNotes = templateCheck.check(fs.readFileSync(plainStyles), { libraries }).warnings
		.map(warning => ({ code: warning.code, message: warning.message }));
	const anchoredOut = path.join(tmp, 'anchored-report.docx');
	const anchoredRun = run([AUDIT, anchoredOut, '--generation-date', '2026-03-14', '--template', anchored]);
	const plainOut = path.join(tmp, 'plain-report.docx');
	const plainRun = run([AUDIT, plainOut, '--generation-date', '2026-03-14', '--template', plainStyles]);
	const notesIn = out => {
		const file = out.replace(/\.docx$/, '.generation-manifest.json');
		return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')).organisationTemplate || {}).notes : null;
	};
	check('a template the check has no notes on prints none and records an empty list',
		anchoredRun.status === 0 && anchoredRun.stderr === '' && JSON.stringify(notesIn(anchoredOut)) === '[]',
		anchoredRun.stderr + JSON.stringify(notesIn(anchoredOut)));
	check('without --mapping the template\'s notes go to stderr and into the manifest, and the report is written',
		plainRun.status === 0 && fs.existsSync(plainOut)
		&& JSON.stringify(plainNotes.map(note => note.code)) === JSON.stringify(['headings-missing'])
		&& notesPrinted(plainRun.stderr, plainNotes.slice(0, 1))
		&& JSON.stringify(notesIn(plainOut)) === JSON.stringify(plainNotes),
		plainRun.stdout + plainRun.stderr);
	const sameLines = (stdout, out) => stdout.split(out.replace(/\.docx$/, '')).join('<report>');
	check('the notes leave stdout as a template with none leaves it',
		anchoredRun.status === 0 && plainRun.stdout !== ''
		&& sameLines(plainRun.stdout, plainOut) === sameLines(anchoredRun.stdout, anchoredOut),
		plainRun.stdout + anchoredRun.stdout);

	const lonelyMapping = run([AUDIT, path.join(tmp, 'z.docx'), '--mapping', mappingFile]);
	check('--mapping without --template shows the usage and writes nothing',
		lonelyMapping.status === 1 && lonelyMapping.stdout.includes('tools/generate-report.js') && !fs.existsSync(path.join(tmp, 'z.docx')));
	const macro = path.join(tmp, 'macro.docx');
	fs.writeFileSync(macro, templates.makeTemplate({ body: templates.para('{{@body}}'), contentType: templates.MACRO_CONTENT_TYPE }));
	const macroRun = run([AUDIT, path.join(tmp, 'm.docx'), '--template', macro, '--mapping', mappingFile]);
	check('a template the check refuses stops with exit code 1, names the problem and writes nothing',
		macroRun.status === 1 && macroRun.stderr.startsWith(lead(COPY.error_prefix)) && (macroRun.stderr.split('\n')[1] || '').startsWith(lead(COPY.template_problem)) && !fs.existsSync(path.join(tmp, 'm.docx')),
		macroRun.stderr);
} finally {
	fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures) {
	console.error(`\n${failures} report command line check(s) failed.`);
	process.exit(1);
}
console.log('\nAll report command line checks passed.');
process.exit(0);
