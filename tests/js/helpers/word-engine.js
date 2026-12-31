// The Workbench's Word engine as a stand-in window, for smokes that drive
// workbench-generate.js under Node without a DOM.
//
// Carries what index.html loads for generation (the vendored PizZip and
// docxtemplater, the writer, both composers, the embedded template and the
// template checker) and records every file the module hands the browser:
// state.downloads holds { filename, type, bytes } in order.
//
// Usage:
//   const { engineWindow } = require('./helpers/word-engine');
//   const view = engineWindow();
//   await WorkbenchGenerate.runStatement({ window: view, buildDocument });
//   view.downloads[0].bytes;
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));

function engineParts() {
	const libraries = runtime.loadLibraries();
	return {
		PizZip: libraries.PizZip,
		docxtemplater: libraries.Docxtemplater,
		DOMParser: libraries.DOMParser,
		XMLSerializer: libraries.XMLSerializer,
		FettleDocxWriter: require(path.join(ROOT, 'app', 'report-docx-writer.js')),
		FettleReportDocument: require(path.join(ROOT, 'app', 'report-document.js')),
		FettleStatementDocument: require(path.join(ROOT, 'app', 'statement-document.js')),
		FettleReportTemplate: require(path.join(ROOT, 'app', 'report-template-data.js')),
		FettleTemplateCheck: require(path.join(ROOT, 'app', 'report-template-check.js')),
	};
}

// `extra` overrides or adds properties, such as a jsdom document.
function engineWindow(extra = {}) {
	const downloads = [];
	const blobs = new Map();
	let next = 0;
	class StandInBlob {
		constructor(parts, options) {
			this.parts = parts;
			this.type = (options && options.type) || '';
		}
	}
	const view = Object.assign(engineParts(), {
		downloads,
		Blob: StandInBlob,
		URL: {
			createObjectURL(blob) {
				next += 1;
				const url = `blob:stand-in/${next}`;
				blobs.set(url, blob);
				return url;
			},
			revokeObjectURL(url) { blobs.delete(url); },
		},
		document: {
			createElement(tag) {
				const element = { tagName: String(tag).toUpperCase(), href: '', download: '' };
				element.click = () => {
					const blob = blobs.get(element.href);
					if (blob) downloads.push({ filename: element.download, type: blob.type, bytes: blob.parts[0] });
				};
				return element;
			},
		},
		setTimeout: (fn, ms) => setTimeout(fn, ms),
		console: { warn() {} },
	}, extra);
	return view;
}

module.exports = { engineParts, engineWindow };
