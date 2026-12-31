/* Smoke test: a Word template saved as Strict Open XML.

   Word can save a document or template as a Strict Open XML Document, the
   ISO/IEC 29500 Strict conformance class: its package relationships use
   the strict relationship types, and its main document's root element is
   in the strict WordprocessingML namespace and carries
   w:conformance="strict". The Word writer (report-docx-writer.js) reads
   the transitional vocabulary only, so every entry point that opens a
   template refuses a strict one with the change to make in Word: render,
   bodyOnlyTemplate, placeBody, readSkeleton, templateFieldNames and
   inspect. Either sign is enough, and a strict hyperlink is not taken for
   linked content. The template check (report-template-check.js) passes
   the refusal on under the code strict-format as the template's only
   error, with no notes. The Node command line refuses a strict template
   given with --template with exit code 1 and the same words, with and
   without --mapping, and refuses a format chosen with --kit whose own
   template is strict. The Workbench's generate dialog refuses one, naming
   the file, and does not keep it. Each transitional template the strict
   ones are built from is used: it renders, checks ready and gives a
   report.

   Every strict template is built in memory from a transitional one, an
   invented template (tests/js/helpers/invented-templates.js) or the
   shipped tagged template, by rewriting its namespaces and relationship
   types to the strict ones and marking its main document strict.
   Run: node tests/js/smoke_template_strict_format.js   (requires jsdom) */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const CLI = path.join(ROOT, 'tools', 'generate-report.js');
const AUDIT = path.join(ROOT, 'tests', 'fixtures', 'sample-interface-audit.json');
const TAGGED = path.join(ROOT, 'report-kit', 'report_template_tagged.docx');
const CONTRACT = path.join(ROOT, 'report-kit', 'report-content-contract.json');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const reportDocument = require(path.join(ROOT, 'app', 'report-document.js'));
const templateCheck = require(path.join(ROOT, 'app', 'report-template-check.js'));
const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const { engineWindow } = require('./helpers/word-engine');
const { makeTemplate, houseTemplate, para } = require('./helpers/invented-templates');

const libraries = runtime.loadLibraries();
const writer = runtime.loadWriter();
const { PizZip } = libraries;
const options = { libraries, fettleFieldNames: reportDocument.REQUIRED_TEMPLATE_FIELDS.concat(['audit_target_label']) };
const audit = JSON.parse(fs.readFileSync(AUDIT, 'utf8'));
const MESSAGE = writer.COPY.strictFormat;
const MODEL = { body: [{ type: 'paragraph', runs: [{ text: 'An invented finding.' }] }], fields: {}, language: 'en-GB' };

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(test, label) {
	for (let i = 0; i < 400; i += 1) {
		if (test()) return true;
		await delay(25);
	}
	throw new Error(`Timed out waiting for ${label}`);
}

// ---- strict templates, built from transitional ones ----

// Each transitional namespace and relationship type the templates use, and
// its strict counterpart. The package's own vocabulary (relationships,
// content types, core properties) and markup compatibility are the same in
// both, so they are left as they are.
const STRICT_VOCABULARY = [
	[/http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/extended-properties/g, 'http://purl.oclc.org/ooxml/officeDocument/relationships/extendedProperties'],
	[/http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/extended-properties/g, 'http://purl.oclc.org/ooxml/officeDocument/extendedProperties'],
	[/http:\/\/schemas\.openxmlformats\.org\/(officeDocument|wordprocessingml|drawingml|schemaLibrary)\/2006\//g, 'http://purl.oclc.org/ooxml/$1/'],
];
const STRICT_MAIN_TYPE = 'http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument';
const STRICT_W = 'http://purl.oclc.org/ooxml/wordprocessingml/main';

function edit(bytes, changes) {
	const zip = new PizZip(bytes);
	Object.entries(changes).forEach(([name, change]) => zip.file(name, change(zip.file(name).asText())));
	return Buffer.from(zip.generate({ type: 'uint8array' }));
}
const toStrictVocabulary = text => STRICT_VOCABULARY.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
const markedStrict = text => text.replace(/<w:document\b/, '<w:document w:conformance="strict"');

// The package as Word saves a Strict Open XML Document: every XML part in
// the strict vocabulary, and the main document marked strict.
function strict(bytes) {
	const zip = new PizZip(bytes);
	const changes = {};
	Object.keys(zip.files).filter(name => !zip.files[name].dir && /\.(xml|rels)$/i.test(name)).forEach(name => {
		changes[name] = name === 'word/document.xml' ? text => markedStrict(toStrictVocabulary(text)) : toStrictVocabulary;
	});
	return edit(bytes, changes);
}
// Only one sign of the strict class: its package relationships, or its
// main document.
const strictRelationshipsOnly = bytes => edit(bytes, { '_rels/.rels': toStrictVocabulary });
const strictDocumentOnly = bytes => edit(bytes, { 'word/document.xml': text => markedStrict(toStrictVocabulary(text)) });

const beforeLastSection = markup => text => {
	const at = text.lastIndexOf('<w:sectPr');
	return text.slice(0, at) + markup + text.slice(at);
};
// An external hyperlink, which a transitional template keeps.
const withHyperlink = bytes => edit(bytes, {
	'word/document.xml': beforeLastSection('<w:p><w:hyperlink r:id="rIdHouseSite" w:history="1"><w:r><w:t>House style guide</w:t></w:r></w:hyperlink></w:p>'),
	'word/_rels/document.xml.rels': text => text.replace('</Relationships>',
		'<Relationship Id="rIdHouseSite" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://www.example.invalid/house-style" TargetMode="External"/></Relationships>'),
});

const partText = (bytes, name) => {
	const file = new PizZip(bytes).file(name);
	return file ? file.asText() : null;
};
const thrown = run => {
	try {
		run();
		return null;
	} catch (error) {
		return error.message;
	}
};
const refusedAsStrict = result => result.status === 'blocked' && result.errors.length === 1
	&& result.errors[0].code === 'strict-format' && result.errors[0].message === MESSAGE && result.warnings.length === 0;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-template-strict-'));
// An empty overlay, so the command line reads only the shipped format.
const emptyOverlay = path.join(tmp, 'empty-overlay');
fs.mkdirSync(emptyOverlay);
const runCli = (args, overlay = emptyOverlay) => spawnSync(process.execPath, [CLI, AUDIT, ...args, '--generation-date', '2026-03-14'], {
	cwd: ROOT, encoding: 'utf8', timeout: 300000, env: Object.assign({}, process.env, { FETTLE_OVERLAY: overlay }),
});
const manifestFor = out => out.replace(/\.docx$/, '.generation-manifest.json');
const nothingWritten = out => !fs.existsSync(out) && !fs.existsSync(manifestFor(out));

(async () => {
	try {
		const tagged = fs.readFileSync(TAGGED);
		const anchored = makeTemplate({ body: para('{{@body}}') });
		const house = houseTemplate();
		const strictAnchored = strict(anchored);
		const strictHouse = strict(house);
		const strictTagged = strict(tagged);

		// ---- the fixture ----
		const strictDocument = partText(strictAnchored, 'word/document.xml');
		check('each strict template is in the strict vocabulary throughout, with its main document marked strict',
			[strictAnchored, strictHouse, strictTagged].every(bytes => partText(bytes, '_rels/.rels').includes(STRICT_MAIN_TYPE)
				&& Object.keys(new PizZip(bytes).files).every(name => !/schemas\.openxmlformats\.org\/(officeDocument|wordprocessingml|drawingml)\//.test(partText(bytes, name) || '')))
			&& strictDocument.includes(`xmlns:w="${STRICT_W}"`) && /<w:document\b[^>]*\sw:conformance="strict"/.test(strictDocument));

		// ---- the writer: every entry point that opens a template ----
		check('render refuses a strict template with the change to make', thrown(() => writer.render(strictAnchored, MODEL, { libraries })) === MESSAGE,
			thrown(() => writer.render(strictAnchored, MODEL, { libraries })));
		check('bodyOnlyTemplate refuses one', thrown(() => writer.bodyOnlyTemplate(strictTagged, { libraries })) === MESSAGE,
			thrown(() => writer.bodyOnlyTemplate(strictTagged, { libraries })));
		check('placeBody refuses one', thrown(() => writer.placeBody(strictHouse, { mode: 'end' }, { libraries })) === MESSAGE,
			thrown(() => writer.placeBody(strictHouse, { mode: 'end' }, { libraries })));
		check('readSkeleton refuses one', thrown(() => writer.readSkeleton(strictTagged, { libraries })) === MESSAGE,
			thrown(() => writer.readSkeleton(strictTagged, { libraries })));
		check('templateFieldNames refuses one', thrown(() => writer.templateFieldNames(strictTagged, { libraries })) === MESSAGE,
			thrown(() => writer.templateFieldNames(strictTagged, { libraries })));
		check('inspect refuses one', thrown(() => writer.inspect(strictAnchored, { libraries })) === MESSAGE,
			thrown(() => writer.inspect(strictAnchored, { libraries })));
		check('strict package relationships alone are refused', thrown(() => writer.render(strictRelationshipsOnly(anchored), MODEL, { libraries })) === MESSAGE,
			thrown(() => writer.render(strictRelationshipsOnly(anchored), MODEL, { libraries })));
		check('a main document in the strict namespace alone is refused', thrown(() => writer.render(strictDocumentOnly(anchored), MODEL, { libraries })) === MESSAGE,
			thrown(() => writer.render(strictDocumentOnly(anchored), MODEL, { libraries })));
		const strictHyperlinked = strict(withHyperlink(anchored));
		check('a strict template with an external hyperlink is refused as strict, not as linked content',
			thrown(() => writer.render(strictHyperlinked, MODEL, { libraries })) === MESSAGE,
			thrown(() => writer.render(strictHyperlinked, MODEL, { libraries })));

		// ---- the template check: one error, no notes ----
		const anchoredResult = templateCheck.check(strictAnchored, options);
		check('the check refuses a strict template under strict-format, as its only error and with no notes',
			refusedAsStrict(anchoredResult), JSON.stringify({ errors: anchoredResult.errors, warnings: anchoredResult.warnings }));
		const houseResult = templateCheck.check(strictHouse, options);
		check('so it does a strict template with no body anchor and fields of its own',
			refusedAsStrict(houseResult), JSON.stringify({ errors: houseResult.errors, warnings: houseResult.warnings }));
		check('and a strict template with an external hyperlink', refusedAsStrict(templateCheck.check(strictHyperlinked, options)),
			JSON.stringify(templateCheck.check(strictHyperlinked, options).errors));

		// ---- the transitional templates: used ----
		const rendered = writer.render(anchored, MODEL, { libraries });
		check('the transitional template the strict one is built from renders', rendered.bytes.length > 0
			&& partText(rendered.bytes, 'word/document.xml').includes('An invented finding.'));
		const hyperlinkedResult = templateCheck.check(withHyperlink(anchored), options);
		check('and checks ready, with its hyperlink', hyperlinkedResult.status === 'ready' && hyperlinkedResult.errors.length === 0,
			JSON.stringify(hyperlinkedResult.errors));
		check('the transitional house template checks ready', templateCheck.check(house, options).status === 'ready',
			JSON.stringify(templateCheck.check(house, options).errors));
		check('the shipped tagged template gives its skeleton, fields and body-only copy',
			writer.readSkeleton(tagged, { libraries }).length > 0 && writer.templateFieldNames(tagged, { libraries }).length > 0
			&& writer.bodyOnlyTemplate(tagged, { libraries }).length > 0);

		// ---- the command line: an organisation's template ----
		const anchoredPath = path.join(tmp, 'anchored.docx');
		fs.writeFileSync(anchoredPath, anchored);
		const strictAnchoredPath = path.join(tmp, 'strict-anchored.docx');
		fs.writeFileSync(strictAnchoredPath, strictAnchored);
		const strictHousePath = path.join(tmp, 'strict-house.docx');
		fs.writeFileSync(strictHousePath, strictHouse);
		const mappingPath = path.join(tmp, 'mapping.json');
		fs.writeFileSync(mappingPath, JSON.stringify({ placement: { mode: 'end' }, fields: {} }));

		const plainOut = path.join(tmp, 'anchored-report.docx');
		const plainRun = runCli([plainOut, '--template', anchoredPath]);
		check('the command line writes a report onto the transitional template', plainRun.status === 0 && fs.existsSync(plainOut), plainRun.stderr);
		const strictOut = path.join(tmp, 'strict-report.docx');
		const strictRun = runCli([strictOut, '--template', strictAnchoredPath]);
		check('it refuses the strict template with exit code 1 and the change to make, and writes nothing',
			strictRun.status === 1 && strictRun.stderr === `ERROR: ${MESSAGE}\n${reportDocument.REPORT_COPY.report_not_written}\n` && nothingWritten(strictOut),
			`${strictRun.status} ${strictRun.stderr}`);
		const mappedOut = path.join(tmp, 'strict-mapped-report.docx');
		const mappedRun = runCli([mappedOut, '--template', strictHousePath, '--mapping', mappingPath]);
		check('with --mapping, the check it runs refuses the strict template with the same words, and nothing else',
			mappedRun.status === 1 && mappedRun.stderr.startsWith('ERROR: ')
			&& mappedRun.stderr.endsWith(`\n- ${MESSAGE}\n${reportDocument.REPORT_COPY.report_not_written}\n`) && mappedRun.stderr.split('\n').length === 4 && nothingWritten(mappedOut),
			`${mappedRun.status} ${mappedRun.stderr}`);

		// ---- the command line: a format's own template ----
		const overlay = path.join(tmp, 'overlay');
		const kitDir = path.join(overlay, 'report-kit', 'kits', 'example-format');
		fs.mkdirSync(kitDir, { recursive: true });
		fs.copyFileSync(CONTRACT, path.join(kitDir, 'report-content-contract.json'));
		fs.writeFileSync(path.join(kitDir, 'layout.json'), JSON.stringify({ schema: 'fettle-report-kit-layout', schemaVersion: 1, extends: 'twelve-area' }));
		fs.writeFileSync(path.join(kitDir, 'kit.json'), JSON.stringify({
			schema: 'fettle-report-kit', schemaVersion: 1, id: 'example-format', label: 'Example format',
			contract: 'report-content-contract.json', layout: 'layout.json', template: 'report_template_tagged.docx',
			files: ['report-content-contract.json', 'layout.json', 'report_template_tagged.docx'],
		}));
		const formatTemplate = path.join(kitDir, 'report_template_tagged.docx');

		fs.writeFileSync(formatTemplate, tagged);
		const formatOut = path.join(tmp, 'format-report.docx');
		const formatRun = runCli([formatOut, '--kit', 'example-format'], overlay);
		check('the command line writes a format chosen with --kit whose own template is transitional',
			formatRun.status === 0 && fs.existsSync(formatOut), formatRun.stderr);

		fs.writeFileSync(formatTemplate, strictTagged);
		const strictFormatOut = path.join(tmp, 'strict-format-report.docx');
		const strictFormatRun = runCli([strictFormatOut, '--kit', 'example-format'], overlay);
		check('it refuses a format whose own template is strict with exit code 1 and the change to make, and writes nothing',
			strictFormatRun.status === 1 && strictFormatRun.stderr === `ERROR: ${MESSAGE}\n${reportDocument.REPORT_COPY.report_not_written}\n` && nothingWritten(strictFormatOut),
			`${strictFormatRun.status} ${strictFormatRun.stderr}`);
		const bothOut = path.join(tmp, 'strict-format-organisation-report.docx');
		const bothRun = runCli([bothOut, '--kit', 'example-format', '--template', anchoredPath], overlay);
		check('and refuses it in the same words when the report goes onto a transitional organisation template',
			bothRun.status === 1 && bothRun.stderr === `ERROR: ${MESSAGE}\n${reportDocument.REPORT_COPY.report_not_written}\n` && nothingWritten(bothOut),
			`${bothRun.status} ${bothRun.stderr}`);

		// ---- the generate dialog ----
		const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', virtualConsole: new VirtualConsole() });
		const win = dom.window;
		const view = Object.assign(engineWindow(), {
			document: win.document,
			Blob: class { constructor(parts, blobOptions) { this.parts = parts; this.type = (blobOptions && blobOptions.type) || ''; } },
			URL: { createObjectURL: () => 'blob:stand-in/1', revokeObjectURL() {} },
		});
		const puts = [];
		let record = null;
		const store = {
			get: async () => record,
			put: async value => { puts.push(value); record = value; return true; },
			setMapping: mapping => { if (record) record.mapping = mapping; },
			remove: async () => { record = null; },
		};
		const overlayNode = await WorkbenchGenerate.openDialog({ window: view, templateStore: store, buildDocument: async () => audit });
		const modal = overlayNode.querySelector('.modal');
		const input = modal.querySelector('input[type="file"]');
		const choose = (name, bytes) => {
			Object.defineProperty(input, 'files', {
				configurable: true,
				value: [{ name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }],
			});
			input.dispatchEvent(new win.Event('change'));
		};

		choose('Strict house.docx', strictHouse);
		await waitFor(() => modal.querySelector('.generate-template-problems'), 'the refusal');
		const problems = modal.querySelector('.generate-template-problems');
		const listed = Array.from(problems.querySelectorAll('li')).map(item => item.textContent);
		check('the dialog refuses the strict template, naming the file and the change to make, and that only',
			problems.textContent.includes('Strict house.docx') && JSON.stringify(listed) === JSON.stringify([MESSAGE])
			&& !modal.querySelector('.generate-template-notes'), problems.textContent);
		check('and does not keep it', puts.length === 0 && record === null);

		choose('House template.docx', house);
		await waitFor(() => puts.length === 1, 'the transitional template to be kept');
		check('the dialog keeps the transitional house template, with no refusal',
			Buffer.compare(Buffer.from(puts[0].bytes), house) === 0 && !modal.querySelector('.generate-template-problems'));
		win.close();
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
	console.log(failures ? `\n${failures} check(s) failed.` : '\nAll Strict Open XML template checks passed.');
	process.exit(failures ? 1 : 0);
})();
