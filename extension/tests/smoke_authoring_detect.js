'use strict';

/* Smoke test for extension/shared/authoring-detect.js.
   Run with: node extension/tests/smoke_authoring_detect.js
   Standalone, no test framework — asserts and exits explicitly, matching the
   root project's smoke test convention and extension/tests/smoke_element_detect.js's
   fixture-DOM style (inline HTML strings rather than a new fixture file, the
   same pattern that smoke's own negative-fixture case already uses). */

const path = require('path');

let JSDOM;
try {
	({ JSDOM } = require('jsdom'));
} catch (e) {
	console.error('FAIL: could not load jsdom – expected it in the repo root node_modules.');
	console.error(e && e.message);
	process.exit(1);
}

const { CAPABILITY_IDS, detectAuthoringSignals } = require(path.join(__dirname, '..', 'shared', 'authoring-detect.js'));
const bank = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));

let failures = 0;
function check(label, cond) {
	if (cond) { console.log(`PASS: ${label}`); }
	else { console.error(`FAIL: ${label}`); failures++; }
}

function docFor(html) {
	return new JSDOM(`<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>Fixture</title></head><body>${html}</body></html>`).window.document;
}

// -- capability ids must line up with the shared bank -----------------------

const bankCapabilityIds = (bank.authoringCapabilities || []).map(c => c.id);
check('every CAPABILITY_IDS entry is a real bank authoringCapabilities id', CAPABILITY_IDS.every(id => bankCapabilityIds.includes(id)));

// -- file inputs --------------------------------------------------------

check('an image-accept file input signals images',
	detectAuthoringSignals(docFor('<input type="file" accept="image/*">')).includes('images'));
check('a video-accept file input signals video',
	detectAuthoringSignals(docFor('<input type="file" accept="video/mp4,video/webm">')).includes('video'));
check('an audio-accept file input signals audio',
	detectAuthoringSignals(docFor('<input type="file" accept="audio/mpeg">')).includes('audio'));
check('a document-extension-accept file input signals documents',
	detectAuthoringSignals(docFor('<input type="file" accept=".pdf,.docx">')).includes('documents'));
check('an unrestricted file input (no accept) conservatively signals documents',
	detectAuthoringSignals(docFor('<input type="file">')).includes('documents'));
check('a multi-type accept signals every matching capability',
	(() => {
		const caps = detectAuthoringSignals(docFor('<input type="file" accept="image/*,video/*">'));
		return caps.includes('images') && caps.includes('video');
	})());
check('an aria-hidden file input is ignored',
	!detectAuthoringSignals(docFor('<input type="file" accept="image/*" aria-hidden="true">')).includes('images'));

// -- contenteditable and rich-text editors -----------------------------

check('a contenteditable region signals text-styling and links',
	(() => {
		const caps = detectAuthoringSignals(docFor('<div contenteditable="true">Write here</div>'));
		return caps.includes('text-styling') && caps.includes('links');
	})());
check('a contenteditable region never signals images (too broad a claim)',
	!detectAuthoringSignals(docFor('<div contenteditable="true">Write here</div>')).includes('images'));
check('a known rich-text editor marker (.ProseMirror) signals text-styling and links',
	(() => {
		const caps = detectAuthoringSignals(docFor('<div class="ProseMirror" role="textbox">Body</div>'));
		return caps.includes('text-styling') && caps.includes('links');
	})());
check('a TinyMCE marker (.tox-tinymce) is recognised',
	detectAuthoringSignals(docFor('<div class="tox-tinymce"></div>')).includes('text-styling'));
check('a CKEditor marker (.ck-editor) is recognised',
	detectAuthoringSignals(docFor('<div class="ck-editor"></div>')).includes('text-styling'));
check('a generic ARIA textbox with aria-multiline signals text-styling and links',
	detectAuthoringSignals(docFor('<div role="textbox" aria-multiline="true"></div>')).includes('links'));

// -- upload-ish buttons/labels -------------------------------------------

check('an "Insert image" button signals images',
	detectAuthoringSignals(docFor('<button type="button">Insert image</button>')).includes('images'));
check('an "Add photo" button signals images',
	detectAuthoringSignals(docFor('<button type="button">Add photo</button>')).includes('images'));
check('a generic "Upload" button signals documents (no more specific claim available)',
	detectAuthoringSignals(docFor('<button type="button">Upload</button>')).includes('documents'));
check('an "Attach file" link signals documents',
	detectAuthoringSignals(docFor('<a href="#" role="button">Attach file</a>')).includes('documents'));
check('an aria-label carrying upload wording is read on a button with no visible text',
	detectAuthoringSignals(docFor('<button type="button" aria-label="Upload document"></button>')).includes('documents'));
check('an unrelated button (no upload-ish wording) signals nothing',
	detectAuthoringSignals(docFor('<button type="button">Submit</button>')).length === 0);

// -- combined fixture, order and dedupe ----------------------------------

const combined = docFor(`
	<input type="file" accept="image/*">
	<div contenteditable="true">Body copy</div>
	<button type="button">Upload document</button>
`);
const combinedSignals = detectAuthoringSignals(combined);
check('results are in CAPABILITY_IDS order', JSON.stringify(combinedSignals) === JSON.stringify(CAPABILITY_IDS.filter(id => combinedSignals.includes(id))));
check('results never repeat a capability id even when several signals agree',
	combinedSignals.length === new Set(combinedSignals).size);
check('the combined fixture reports images, text-styling, links and documents',
	['images', 'text-styling', 'links', 'documents'].every(id => combinedSignals.includes(id)));
check('the combined fixture does not report video or audio (no such signal present)',
	!combinedSignals.includes('video') && !combinedSignals.includes('audio'));

// -- negative fixture: a plain content page with no authoring signals ------

const negative = docFor('<h1>About us</h1><p>We are a friendly team. <a href="/contact">Contact us</a>.</p>');
check('a plain content page with no authoring surface reports no signals', detectAuthoringSignals(negative).length === 0);

// -- resilience -------------------------------------------------------------

check('a document with no body content still returns an array', Array.isArray(detectAuthoringSignals(docFor(''))));

if (failures) {
	console.error(`FAILED (${failures})`);
	process.exit(1);
}
console.log('All authoring-detect smoke checks passed.');
process.exit(0);
