/* Smoke test: what an organisation's template links to outside the file.

   A template attached to another template outside the file carries a link
   Word follows whenever a document made from it opens. No report carries
   it: the writer (report-docx-writer.js) leaves out the relationship, the
   attachedTemplate element and the setting that updates styles from that
   template, the template check (report-template-check.js) notes that it
   does, and the template is kept exactly as it was chosen. A template that
   links to a picture, frame, object, subdocument or data source outside
   the file is refused, as one with macros is, with the change to make in
   Word. An external hyperlink keeps its target. A template with none of
   these is ready with no note, and its report keeps the template's
   settings and every relationships part. The writer, the Node command
   line and the Workbench's generate dialog are each held to this. The
   command line writes each of the check's notes to stderr as a "Note:"
   line and records them in the generation manifest.

   Every template is invented and built in memory
   (tests/js/helpers/invented-templates.js), and every address outside the
   file is under .invalid.
   Run: node tests/js/smoke_template_external_links.js   (requires jsdom) */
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

// ---- invented templates ----

const R_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const ATTACHED_HOST = 'templates.example.invalid';
const ATTACHED_TARGET = 'file:///\\\\templates.example.invalid\\house\\house-report.dotm';
const HOUSE_SITE = 'https://www.example.invalid/house-style';
const MODEL = { body: [{ type: 'paragraph', runs: [{ text: 'An invented finding.' }] }], fields: {}, language: 'en-GB' };

const external = (id, type, target) => `<Relationship Id="${id}" Type="${R_TYPE}/${type}" Target="${target}" TargetMode="External"/>`;
const withRelationship = relationship => text => (text
	? text.replace('</Relationships>', `${relationship}</Relationships>`)
	: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${RELS_NS}">${relationship}</Relationships>`);
// Puts markup just before the body's final section properties.
const beforeLastSection = markup => text => {
	const at = text.lastIndexOf('<w:sectPr');
	return text.slice(0, at) + markup + text.slice(at);
};

function edit(bytes, changes) {
	const zip = new PizZip(bytes);
	Object.entries(changes).forEach(([name, change]) => {
		const file = zip.file(name);
		zip.file(name, change(file ? file.asText() : null));
	});
	return Buffer.from(zip.generate({ type: 'uint8array' }));
}

// Word's own form: the settings part names the template through a
// relationship, with "Automatically update document styles" on.
const attached = (bytes, relsName = 'word/_rels/settings.xml.rels', also = '') => edit(bytes, {
	'word/settings.xml': text => text.replace('<w:defaultTabStop', '<w:attachedTemplate r:id="rIdHouseTemplate"/><w:linkStyles/><w:defaultTabStop'),
	[relsName]: withRelationship(external('rIdHouseTemplate', 'attachedTemplate', ATTACHED_TARGET) + also),
});

const LINKED_PICTURE = '<w:p><w:r><w:drawing>'
	+ '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">'
	+ '<wp:extent cx="914400" cy="914400"/><wp:docPr id="901" name="House logo"/>'
	+ '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
	+ '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="901" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr>'
	+ '<pic:blipFill><a:blip r:link="rIdHouseLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
	+ '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
	+ '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';

// A picture inserted with Insert > Pictures > Link to File.
const linkedPicture = bytes => edit(bytes, {
	'word/document.xml': beforeLastSection(LINKED_PICTURE),
	'word/_rels/document.xml.rels': withRelationship(external('rIdHouseLogo', 'image', 'file:///\\\\pictures.example.invalid\\house\\logo.png')),
});

// A frames page whose frame shows a page outside the file.
const framed = bytes => edit(bytes, {
	'word/webSettings.xml': text => text.replace('<w:allowPNG/>', '<w:frameset><w:frame><w:name w:val="Contents"/><w:sourceFileName r:id="rIdHouseFrame"/></w:frame></w:frameset><w:allowPNG/>'),
	'word/_rels/webSettings.xml.rels': withRelationship(external('rIdHouseFrame', 'frame', 'https://intranet.example.invalid/contents.htm')),
});

const linkedTo = (relsName, type, target) => bytes => edit(bytes, { [relsName]: withRelationship(external('rIdHouseLinked', type, target)) });
const OTHER_LINKS = [
	['a linked object', linkedTo('word/_rels/document.xml.rels', 'oleObject', 'file:///\\\\files.example.invalid\\house\\figures.xlsx')],
	['a subdocument', linkedTo('word/_rels/document.xml.rels', 'subDocument', 'file:///\\\\files.example.invalid\\house\\annex.docx')],
	['a mail merge data source', linkedTo('word/_rels/settings.xml.rels', 'mailMergeSource', 'file:///\\\\files.example.invalid\\house\\contacts.xlsx')],
];

const withHyperlink = bytes => edit(bytes, {
	'word/document.xml': beforeLastSection('<w:p><w:hyperlink r:id="rIdHouseSite" w:history="1"><w:r><w:t>House style guide</w:t></w:r></w:hyperlink></w:p>'),
	'word/_rels/document.xml.rels': withRelationship(external('rIdHouseSite', 'hyperlink', HOUSE_SITE)),
});

// ---- reading a package back ----

function relationships(bytes) {
	const zip = new PizZip(bytes);
	const out = [];
	Object.keys(zip.files).filter(name => /(^|\/)_rels\/[^/]*\.rels$/i.test(name)).forEach(part => {
		const doc = new libraries.DOMParser().parseFromString(zip.file(part).asText(), 'application/xml');
		Array.from(doc.getElementsByTagName('*')).filter(el => el.localName === 'Relationship').forEach(rel => out.push({
			part,
			id: rel.getAttribute('Id'),
			type: rel.getAttribute('Type'),
			target: rel.getAttribute('Target'),
			mode: rel.getAttribute('TargetMode') || '',
		}));
	});
	return out;
}
const partText = (bytes, name) => {
	const file = new PizZip(bytes).file(name);
	return file ? file.asText() : null;
};
// Whatever a report still carries of an attached template.
function attachedTraces(bytes) {
	const traces = relationships(bytes).filter(rel => /\/attachedTemplate$/i.test(rel.type)).map(rel => `${rel.part}: ${rel.id}`);
	const settings = partText(bytes, 'word/settings.xml') || '';
	if (/attachedTemplate/.test(settings)) traces.push('word/settings.xml: attachedTemplate');
	if (/linkStyles/.test(settings)) traces.push('word/settings.xml: linkStyles');
	const zip = new PizZip(bytes);
	Object.keys(zip.files).filter(name => !zip.files[name].dir && zip.file(name).asBinary().includes(ATTACHED_HOST))
		.forEach(name => traces.push(`${name}: the attached template's address`));
	return traces;
}
const refused = (result, message) => result.status === 'blocked' && result.errors.length === 1
	&& result.errors[0].code === 'linked-content' && result.errors[0].message === message;
const renderError = bytes => {
	try {
		writer.render(bytes, MODEL, { libraries });
		return null;
	} catch (error) {
		return error.message;
	}
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-template-links-'));
// An empty overlay, so the command line reads only the shipped format.
const emptyOverlay = path.join(tmp, 'empty-overlay');
fs.mkdirSync(emptyOverlay);
const runCli = args => spawnSync(process.execPath, [CLI, AUDIT, ...args, '--generation-date', '2026-03-14'], {
	cwd: ROOT, encoding: 'utf8', timeout: 300000, env: Object.assign({}, process.env, { FETTLE_OVERLAY: emptyOverlay }),
});

(async () => {
	try {
		const anchored = makeTemplate({ body: para('{{@body}}') });

		// ---- an attached template: noted, and left out of every report ----
		const attachedTemplate = attached(anchored);
		const kept = Buffer.from(attachedTemplate);
		const attachedResult = templateCheck.check(attachedTemplate, options);
		check('a template attached to another template outside the file can be used',
			attachedResult.status === 'ready' && attachedResult.errors.length === 0, JSON.stringify(attachedResult.errors));
		check('the check notes that the report leaves out the link, as one of its notes on the report',
			attachedResult.inspection.attachedTemplate === true
			&& attachedResult.warnings.filter(w => w.code === 'attached-template').length === 1
			&& attachedResult.warnings.some(w => w.code === 'attached-template' && w.message === templateCheck.COPY.attachedTemplate),
			JSON.stringify(attachedResult.warnings));
		const attachedReport = writer.render(attachedTemplate, MODEL, { libraries });
		check('the report carries no attached-template relationship, element, style-update setting or address',
			attachedTraces(attachedReport.bytes).length === 0, attachedTraces(attachedReport.bytes).join('; '));
		check('a relationships part left with nothing in it is left out too',
			partText(attachedReport.bytes, 'word/_rels/settings.xml.rels') === null
			&& !/settings\.xml\.rels/.test(partText(attachedReport.bytes, '[Content_Types].xml')));
		const unattachedLog = writer.render(anchored, MODEL, { libraries }).log;
		check('the writer logs what it left out', attachedReport.log.length === unattachedLog.length + 1,
			JSON.stringify({ attached: attachedReport.log, unattached: unattachedLog }));
		check('the template given to the writer is unchanged', Buffer.compare(kept, attachedTemplate) === 0);
		check('and still carries its link', attachedTraces(attachedTemplate).length > 0);

		const sharedPart = attached(anchored, 'word/_rels/settings.xml.rels', external('rIdHouseSite', 'hyperlink', HOUSE_SITE));
		const sharedReport = writer.render(sharedPart, MODEL, { libraries });
		const sharedRels = relationships(sharedReport.bytes).filter(rel => rel.part === 'word/_rels/settings.xml.rels');
		check('a relationship sharing the part with an attached template stays as it was',
			attachedTraces(sharedReport.bytes).length === 0
			&& JSON.stringify(sharedRels.map(rel => [rel.id, rel.type, rel.target, rel.mode])) === JSON.stringify([['rIdHouseSite', `${R_TYPE}/hyperlink`, HOUSE_SITE, 'External']]),
			JSON.stringify(sharedRels));

		const otherCase = attached(anchored, 'word/_rels/Settings.xml.rels');
		check('a relationships part named in other letter case is read as Word reads it',
			templateCheck.check(otherCase, options).inspection.attachedTemplate === true
			&& attachedTraces(writer.render(otherCase, MODEL, { libraries }).bytes).length === 0);

		const houseAttached = attached(houseTemplate());
		const placedReport = writer.render(writer.placeBody(houseAttached, { mode: 'end' }, { libraries }), MODEL, { libraries });
		check('a template placed at the end of the document leaves the link out of its report too', attachedTraces(placedReport.bytes).length === 0);

		// ---- linked content: refused ----
		const pictureTemplate = linkedPicture(anchored);
		check('a template with a linked picture is refused with the change to make',
			refused(templateCheck.check(pictureTemplate, options), writer.COPY.linkedContent), JSON.stringify(templateCheck.check(pictureTemplate, options).errors));
		check('the writer will not render onto it', renderError(pictureTemplate) === writer.COPY.linkedContent, renderError(pictureTemplate));
		const frameTemplate = framed(anchored);
		check('a template with a frame showing a page outside the file is refused with the change to make',
			refused(templateCheck.check(frameTemplate, options), writer.COPY.linkedContent), JSON.stringify(templateCheck.check(frameTemplate, options).errors));
		check('the writer will not render onto it either', renderError(frameTemplate) === writer.COPY.linkedContent, renderError(frameTemplate));
		OTHER_LINKS.forEach(([label, build]) => {
			const bytes = build(anchored);
			check(`a template with ${label} outside the file is refused`,
				refused(templateCheck.check(bytes, options), writer.COPY.linkedContent) && renderError(bytes) === writer.COPY.linkedContent,
				JSON.stringify(templateCheck.check(bytes, options).errors));
		});
		check('a template that is both attached and linked is refused',
			refused(templateCheck.check(attached(pictureTemplate), options), writer.COPY.linkedContent));

		// ---- an external hyperlink: untouched ----
		const hyperlinked = withHyperlink(anchored);
		const hyperlinkResult = templateCheck.check(hyperlinked, options);
		check('a template with an external hyperlink can be used, with no note about it',
			hyperlinkResult.status === 'ready' && hyperlinkResult.errors.length === 0
			&& !hyperlinkResult.warnings.some(w => w.code === 'attached-template'), JSON.stringify(hyperlinkResult.errors));
		const hyperlinkReport = writer.render(hyperlinked, MODEL, { libraries });
		const site = relationships(hyperlinkReport.bytes).filter(rel => rel.id === 'rIdHouseSite');
		check('the hyperlink keeps its relationship exactly',
			JSON.stringify(site) === JSON.stringify([{ part: 'word/_rels/document.xml.rels', id: 'rIdHouseSite', type: `${R_TYPE}/hyperlink`, target: HOUSE_SITE, mode: 'External' }]),
			JSON.stringify(site));
		check('and the paragraph still links through it', /<w:hyperlink r:id="rIdHouseSite"/.test(partText(hyperlinkReport.bytes, 'word/document.xml')));

		// ---- a template with none of these: no note, nothing left out ----
		const plain = houseTemplate();
		const plainResult = templateCheck.check(plain, options);
		check('a template with no outside links is ready, with no note about them',
			plainResult.status === 'ready' && plainResult.inspection.attachedTemplate === false
			&& !plainResult.warnings.some(w => w.code === 'attached-template'),
			JSON.stringify(plainResult.warnings));
		const plainReport = writer.render(writer.placeBody(plain, { mode: 'end' }, { libraries }), MODEL, { libraries });
		const relsParts = bytes => Object.keys(new PizZip(bytes).files).filter(name => /_rels\//.test(name)).sort();
		check('its report keeps its settings part as it was, and every relationships part',
			partText(plainReport.bytes, 'word/settings.xml') === partText(plain, 'word/settings.xml')
			&& JSON.stringify(relsParts(plainReport.bytes)) === JSON.stringify(relsParts(plain))
			&& !plainReport.log.some(entry => /attached template/.test(entry)),
			JSON.stringify(plainReport.log));

		// ---- the command line ----
		const attachedPath = path.join(tmp, 'attached.docx');
		fs.writeFileSync(attachedPath, attachedTemplate);
		const attachedOut = path.join(tmp, 'attached-report.docx');
		const attachedRun = runCli([attachedOut, '--template', attachedPath]);
		check('the command line writes a report from an attached template, leaving out the link',
			attachedRun.status === 0 && fs.existsSync(attachedOut) && attachedTraces(fs.readFileSync(attachedOut)).length === 0,
			attachedRun.stderr);
		check('and leaves the template file as it was', Buffer.compare(fs.readFileSync(attachedPath), kept) === 0);
		const notesIn = out => {
			const file = out.replace(/\.docx$/, '.generation-manifest.json');
			return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')).organisationTemplate || {}).notes : null;
		};
		check('it writes the check\'s note to stderr on a line of its own, and nothing about it to stdout',
			attachedRun.stderr === `Note: ${templateCheck.COPY.attachedTemplate}\n` && !attachedRun.stdout.includes(templateCheck.COPY.attachedTemplate),
			attachedRun.stderr);
		check('and records the note in the generation manifest',
			JSON.stringify(notesIn(attachedOut)) === JSON.stringify([{ code: 'attached-template', message: templateCheck.COPY.attachedTemplate }]),
			JSON.stringify(notesIn(attachedOut)));

		const mappingPath = path.join(tmp, 'mapping.json');
		fs.writeFileSync(mappingPath, JSON.stringify({ placement: { mode: 'end' }, fields: {} }));
		const houseAttachedPath = path.join(tmp, 'house-attached.docx');
		fs.writeFileSync(houseAttachedPath, houseAttached);
		const mappedOut = path.join(tmp, 'mapped-report.docx');
		const mappedRun = runCli([mappedOut, '--template', houseAttachedPath, '--mapping', mappingPath]);
		check('so does a checked template under a mapping',
			mappedRun.status === 0 && fs.existsSync(mappedOut) && attachedTraces(fs.readFileSync(mappedOut)).length === 0, mappedRun.stderr);
		const houseAttachedNotes = templateCheck.check(houseAttached, options).warnings.map(w => ({ code: w.code, message: w.message }));
		check('and it writes and records each of the check\'s notes, the link\'s among them',
			houseAttachedNotes.some(note => note.code === 'attached-template')
			&& mappedRun.stderr === houseAttachedNotes.map(note => `Note: ${note.message}\n`).join('')
			&& JSON.stringify(notesIn(mappedOut)) === JSON.stringify(houseAttachedNotes),
			mappedRun.stderr + JSON.stringify(notesIn(mappedOut)));

		const picturePath = path.join(tmp, 'picture.docx');
		fs.writeFileSync(picturePath, pictureTemplate);
		const pictureOut = path.join(tmp, 'picture-report.docx');
		const pictureRun = runCli([pictureOut, '--template', picturePath]);
		check('the command line refuses a linked picture with exit code 1 and the change to make, and writes nothing',
			pictureRun.status === 1 && pictureRun.stderr === `ERROR: ${writer.COPY.linkedContent}\n${reportDocument.REPORT_COPY.report_not_written}\n`
			&& !fs.existsSync(pictureOut) && !fs.existsSync(pictureOut.replace(/\.docx$/, '.generation-manifest.json')),
			pictureRun.stderr);

		const framePath = path.join(tmp, 'frame.docx');
		fs.writeFileSync(framePath, framed(makeTemplate({})));
		const frameOut = path.join(tmp, 'frame-report.docx');
		const frameRun = runCli([frameOut, '--template', framePath, '--mapping', mappingPath]);
		check('a frame is refused by the check the mapping runs, with the same words',
			frameRun.status === 1 && frameRun.stderr.startsWith('ERROR: ')
			&& frameRun.stderr.endsWith(`\n- ${writer.COPY.linkedContent}\n${reportDocument.REPORT_COPY.report_not_written}\n`)
			&& !fs.existsSync(frameOut), frameRun.stderr);

		// ---- the generate dialog ----
		const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', virtualConsole: new VirtualConsole() });
		const win = dom.window;
		const blobs = new Map();
		const downloads = [];
		win.HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download, bytes: blobs.get(this.href).parts[0] }); };
		const view = Object.assign(engineWindow(), {
			document: win.document,
			Blob: class { constructor(parts, blobOptions) { this.parts = parts; this.type = (blobOptions && blobOptions.type) || ''; } },
			URL: {
				createObjectURL(blob) {
					const url = `blob:stand-in/${blobs.size + 1}`;
					blobs.set(url, blob);
					return url;
				},
				revokeObjectURL() {},
			},
		});
		const puts = [];
		let record = null;
		const store = {
			get: async () => record,
			put: async value => { puts.push(value); record = value; return true; },
			setMapping: mapping => { if (record) record.mapping = mapping; },
			remove: async () => { record = null; },
		};
		const overlay = await WorkbenchGenerate.openDialog({ window: view, templateStore: store, buildDocument: async () => audit });
		const modal = overlay.querySelector('.modal');
		const input = modal.querySelector('input[type="file"]');
		const choose = (name, bytes) => {
			Object.defineProperty(input, 'files', {
				configurable: true,
				value: [{ name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }],
			});
			input.dispatchEvent(new win.Event('change'));
		};

		choose('House template.docx', houseAttached);
		await waitFor(() => puts.length === 1 && modal.querySelector('.generate-template-notes'), 'the template check');
		const notes = modal.querySelector('.generate-template-notes');
		const generateButton = modal.querySelector('[data-act="generate"]');
		check('the dialog notes that the report leaves out the link, above the action that writes it',
			notes.textContent.includes(templateCheck.COPY.attachedTemplate) && !!generateButton
			&& !!(notes.compareDocumentPosition(generateButton) & win.Node.DOCUMENT_POSITION_FOLLOWING),
			notes.textContent);
		check('the browser keeps the template exactly as chosen', Buffer.compare(Buffer.from(puts[0].bytes), houseAttached) === 0);
		generateButton.click();
		await waitFor(() => downloads.length === 1 && !modal.querySelector('[data-act="generate"][disabled]'), 'the report');
		check('the report the dialog writes leaves out the link', attachedTraces(Buffer.from(downloads[0].bytes)).length === 0,
			attachedTraces(Buffer.from(downloads[0].bytes)).join('; '));
		check('and the kept template still carries it', Buffer.compare(Buffer.from(record.bytes), houseAttached) === 0);

		choose('Linked logo.docx', linkedPicture(houseTemplate()));
		await waitFor(() => modal.querySelector('.generate-template-problems'), 'the refusal');
		const problems = modal.querySelector('.generate-template-problems').textContent;
		check('the dialog refuses a template with a linked picture, naming it and the change to make',
			problems.includes('Linked logo.docx') && problems.includes(writer.COPY.linkedContent), problems);
		check('and does not keep it', puts.length === 1 && Buffer.compare(Buffer.from(record.bytes), houseAttached) === 0);
		win.close();
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
	console.log(failures ? `\n${failures} check(s) failed.` : '\nAll template outside-link checks passed.');
	process.exit(failures ? 1 : 0);
})();
