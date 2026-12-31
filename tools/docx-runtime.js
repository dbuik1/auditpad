/* Loads the vendored Word libraries and the report writer under Node.

   PizZip and docxtemplater are vendored as their browser builds, which
   attach themselves to `window`. Each is run in this realm (so its typed
   arrays are Node's own) with a stand-in `window` that carries the XML
   parser and serialiser from the vendored @xmldom/xmldom. Nothing here
   reaches the network or needs `npm install`. */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const VENDOR = path.join(ROOT, 'vendor', 'docx');

let cached = null;

function runBrowserBuild(file, shim) {
	const source = fs.readFileSync(file, 'utf8');
	const wrapped = vm.runInThisContext(`(function (window, self, module, exports, define) {${source}\n})`, { filename: file });
	wrapped.call(shim, shim, shim, undefined, undefined, undefined);
}

function loadLibraries() {
	if (cached) return cached;
	const xmldom = require(path.join(VENDOR, 'xmldom', 'index.js'));
	const shim = {
		DOMParser: xmldom.DOMParser,
		XMLSerializer: xmldom.XMLSerializer,
		XMLDocument: xmldom.Document,
		Document: xmldom.Document,
	};
	runBrowserBuild(path.join(VENDOR, 'pizzip.min.js'), shim);
	runBrowserBuild(path.join(VENDOR, 'docxtemplater.min.js'), shim);
	if (typeof shim.PizZip !== 'function' || typeof shim.docxtemplater !== 'function') {
		throw new Error('The vendored Word libraries did not load; run node tools/fetch-docx-libraries.js to check them.');
	}
	cached = {
		PizZip: shim.PizZip,
		Docxtemplater: shim.docxtemplater,
		DOMParser: xmldom.DOMParser,
		XMLSerializer: xmldom.XMLSerializer,
	};
	return cached;
}

function loadWriter() {
	return require(path.join(ROOT, 'app', 'report-docx-writer.js'));
}

module.exports = { loadLibraries, loadWriter };
