/* Auditpad – the report formats an overlay supplies, for the Node tools.

   A report format beyond the shipped one lives in the private overlay
   (tools/fettle-overlay.js says where), as a folder under
   <overlay>/report-kit/kits/ holding a kit.json record:

     { "schema": "fettle-report-kit", "schemaVersion": 1, "id", "label",
       "contract": "report-content-contract.json",
       "layout": "layout.json",
       "template": "report_template_tagged.docx",
       "files": [ every file the format uses, each in its own folder ] }

   The contract and layout are JSON documents report-content-contract.js
   validates; the template is the format's tagged Word template. The same
   record may also name the Python module report-kit/generate_report.py
   builds the format from; this loader does not read it.

   loadKit returns a format as report-document.js composes it, with its
   template's bytes; kitDocumentFromDirectory returns it as the base64 report kit
   document a team pack carries to the Workbench. */
'use strict';

const fs = require('fs');
const path = require('path');

const overlay = require('./fettle-overlay.js');
const content = require(path.join(overlay.ROOT, 'app', 'report-content-contract.js'));

const KIT_RECORD_SCHEMA = 'fettle-report-kit';
const KIT_RECORD_FILE = 'kit.json';
const KITS_PATH = ['report-kit', 'kits'];
const KIT_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DOCUMENT_KEYS = ['contract', 'layout', 'template'];

class ReportKitError extends Error {
	constructor(message) {
		super(message);
		this.name = 'ReportKitError';
		this.code = 'report-kit-unreadable';
	}
}

function readJson(file, origin) {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
	} catch (problem) {
		throw new ReportKitError(`${origin} could not be read: ${problem.message}`);
	}
}

// The folder holding the overlay's kit folders, or null when there is none.
function kitsDirectory(options = {}) {
	const root = overlay.overlayRoot(options);
	const directory = root ? path.join(root, ...KITS_PATH) : null;
	try {
		return directory && fs.statSync(directory).isDirectory() ? directory : null;
	} catch {
		return null;
	}
}

/* A kit folder's record, checked: its id, label and the three files the
   Node tools read, each listed among its files and present beside it. */
function readKitRecord(directory) {
	const recordPath = path.join(directory, KIT_RECORD_FILE);
	const origin = recordPath;
	const record = readJson(recordPath, origin);
	if (!record || typeof record !== 'object' || record.schema !== KIT_RECORD_SCHEMA || record.schemaVersion !== 1) {
		throw new ReportKitError(`${origin} is not a version 1 ${KIT_RECORD_SCHEMA} record.`);
	}
	if (typeof record.id !== 'string' || !KIT_ID_PATTERN.test(record.id)) {
		throw new ReportKitError(`${origin} needs a lower-case kebab-case report format id.`);
	}
	if (typeof record.label !== 'string' || !record.label.trim()) {
		throw new ReportKitError(`${origin} needs a label for the report format ${record.id}.`);
	}
	const files = Array.isArray(record.files) ? record.files : [];
	if (!files.length || !files.every(name => typeof name === 'string' && name)) {
		throw new ReportKitError(`${origin} lists no files for the report format ${record.id}.`);
	}
	files.forEach(name => {
		if (path.isAbsolute(name) || name.replace(/\\/g, '/').split('/').includes('..')) {
			throw new ReportKitError(`${origin} lists a file outside its own folder: ${name}.`);
		}
	});
	DOCUMENT_KEYS.forEach(key => {
		const name = record[key];
		if (typeof name !== 'string' || !name) {
			throw new ReportKitError(`${origin} names no ${key} file; name one so the report format ${record.id} can be written.`);
		}
		if (!files.includes(name)) throw new ReportKitError(`${origin} does not list its own ${key} file, ${name}, among its files.`);
		let present = false;
		try { present = fs.statSync(path.join(directory, name)).isFile(); } catch { present = false; }
		if (!present) throw new ReportKitError(`${origin} lists a file that is not there: ${name}.`);
	});
	return record;
}

// The ids of the overlay's report formats, in folder order.
function overlayKitIds(options = {}) {
	const directory = kitsDirectory(options);
	if (!directory) return [];
	return fs.readdirSync(directory).sort()
		.filter(name => {
			try { return fs.statSync(path.join(directory, name, KIT_RECORD_FILE)).isFile(); } catch { return false; }
		})
		.map(name => {
			const record = readJson(path.join(directory, name, KIT_RECORD_FILE), path.join(directory, name, KIT_RECORD_FILE));
			return record && typeof record.id === 'string' ? record.id : name;
		});
}

// Every format the Node tools can write: the shipped one, then the
// overlay's.
function availableKitIds(options = {}) {
	return [content.SHIPPED_KIT_ID].concat(overlayKitIds(options).filter(id => id !== content.SHIPPED_KIT_ID));
}

function kitDirectory(id, options = {}) {
	const directory = kitsDirectory(options);
	if (!directory) return null;
	for (const name of fs.readdirSync(directory).sort()) {
		const recordPath = path.join(directory, name, KIT_RECORD_FILE);
		let isFile = false;
		try { isFile = fs.statSync(recordPath).isFile(); } catch { isFile = false; }
		if (!isFile) continue;
		const record = readJson(recordPath, recordPath);
		if (record && record.id === id) return path.join(directory, name);
	}
	return null;
}

/* A kit folder as a report kit document: the version-2 document a team
   pack carries, with the template base64-encoded. Throws ReportKitError
   when the folder or its documents do not hold a whole format. */
function kitDocumentFromDirectory(directory) {
	const record = readKitRecord(directory);
	const document = {
		schema: content.REPORT_KIT_DOCUMENT_SCHEMA,
		schemaVersion: 2,
		id: record.id,
		label: record.label.trim(),
		contract: readJson(path.join(directory, record.contract), path.join(directory, record.contract)),
		layout: readJson(path.join(directory, record.layout), path.join(directory, record.layout)),
		template: fs.readFileSync(path.join(directory, record.template)).toString('base64'),
	};
	try {
		content.validateReportKitDocument(document, `the report format ${record.id}`);
	} catch (problem) {
		throw new ReportKitError(problem.message);
	}
	return { document, record, templatePath: path.join(directory, record.template) };
}

/* The named format: { kit, templatePath, templateBytes }, where kit is
   what report-document.js's compose takes as options.kit. The shipped
   format's template is the tracked one; an overlay format's is its own.
   Returns null for an id no format carries. */
function loadKit(id, options = {}) {
	const name = String(id || '').trim() || content.SHIPPED_KIT_ID;
	if (name === content.SHIPPED_KIT_ID) {
		const templatePath = path.join(overlay.ROOT, 'report-kit', 'report_template_tagged.docx');
		return { kit: content.kitForId(name), templatePath, templateBytes: fs.readFileSync(templatePath) };
	}
	const directory = kitDirectory(name, options);
	if (!directory) return null;
	const { document, templatePath } = kitDocumentFromDirectory(directory);
	const kit = content.validateReportKitDocument(document, `the report format ${name}`);
	return { kit, templatePath, templateBytes: Buffer.from(document.template, 'base64') };
}

module.exports = {
	KIT_RECORD_SCHEMA,
	ReportKitError,
	availableKitIds,
	kitDocumentFromDirectory,
	loadKit,
	overlayKitIds,
	readKitRecord,
};
