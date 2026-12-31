/* Auditpad Scanner — content-authoring signal detection.
   Advisory heuristics only: while a scan runs, look for signals that USERS
   (not just the platform's own authors) can add or format content on the
   page — file inputs, contenteditable regions, known rich-text editor
   markers, and upload buttons. The log translates these signals using
   the question bank's capability ids. Only a tester can confirm them.

   Pure DOM logic, no browser-only APIs: this runs both as a content script
   in a real page and inside a Node/jsdom smoke test, so nothing here may
   rely on layout (getBoundingClientRect, computed style, rendered size) —
   the same constraint shared/element-detect.js follows. Loadable in the
   browser (global `ScannerAuthoringDetect`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerAuthoringDetect = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// Must match ids in the shared question bank's `authoringCapabilities`.
	const CAPABILITY_IDS = ['images', 'video', 'audio', 'documents', 'text-styling', 'links'];

	// Common rich-text editor "root" markers. A page using any of these is
	// treated as offering free-text formatting (and, since formatted text
	// commonly carries links), text-styling plus links — never images, which
	// needs a more specific signal (a file input) to avoid over-claiming.
	const RICH_TEXT_EDITOR_SELECTOR = '.tox-tinymce, .cke_editable, .ck-editor, .ProseMirror, .ql-editor, [role="textbox"][aria-multiline="true"]';

	const UPLOAD_TEXT_PATTERN = /upload|attach|insert image|add photo/i;
	const IMAGE_UPLOAD_TEXT_PATTERN = /insert image|add photo|upload image|upload photo/i;
	const DOCUMENT_EXTENSION_PATTERN = /\.(pdf|docx?|pptx?|xlsx?|rtf|odt)(?:[,;\s]|$)/i;

	function isAriaHidden(el) {
		return !!el.getAttribute && el.getAttribute('aria-hidden') === 'true';
	}

	function textOf(el) {
		return (el.textContent || '').trim();
	}

	// File inputs: an explicit MIME family in `accept` maps to that
	// capability; explicit document extensions map to documents; an input
	// with no `accept` restriction at all is the most common "attach
	// anything" pattern, so it conservatively maps to documents (the
	// broadest, safest guess — never assumed to be images specifically).
	function fileInputSignals(doc) {
		const caps = new Set();
		doc.querySelectorAll('input[type="file"]').forEach(el => {
			if (isAriaHidden(el)) return;
			const accept = (el.getAttribute('accept') || '').toLowerCase().trim();
			if (!accept) { caps.add('documents'); return; }
			if (/image\//.test(accept)) caps.add('images');
			if (/video\//.test(accept)) caps.add('video');
			if (/audio\//.test(accept)) caps.add('audio');
			if (DOCUMENT_EXTENSION_PATTERN.test(accept)) caps.add('documents');
		});
		return caps;
	}

	// contenteditable regions: free-text formatting, so text-styling and
	// links — the same conservative mapping as a rich-text editor, and
	// never images (a contenteditable region alone says nothing about image
	// upload support).
	function contentEditableSignals(doc) {
		const caps = new Set();
		doc.querySelectorAll('[contenteditable]').forEach(el => {
			if (isAriaHidden(el)) return;
			const value = (el.getAttribute('contenteditable') || '').toLowerCase();
			if (value === '' || value === 'true') { caps.add('text-styling'); caps.add('links'); }
		});
		return caps;
	}

	function richTextEditorSignals(doc) {
		const caps = new Set();
		const found = doc.querySelector(RICH_TEXT_EDITOR_SELECTOR);
		if (found && !isAriaHidden(found)) { caps.add('text-styling'); caps.add('links'); }
		return caps;
	}

	// Upload-ish buttons/labels: visible text naming an upload/attach action.
	// "insert image"/"add photo"/"upload image" wording maps to images
	// specifically; plainer "upload"/"attach" wording (attachment buttons,
	// generic uploaders) maps to documents, the same conservative default
	// the file-input heuristic uses for an unrestricted uploader.
	function uploadButtonSignals(doc) {
		const caps = new Set();
		const controlSelector = 'button, a, [role="button"], label, input[type="button"], input[type="submit"]';
		doc.querySelectorAll(controlSelector).forEach(el => {
			if (isAriaHidden(el)) return;
			const label = [textOf(el), el.getAttribute('aria-label') || '', el.getAttribute('value') || ''].join(' ').trim();
			if (!label) return;
			if (IMAGE_UPLOAD_TEXT_PATTERN.test(label)) { caps.add('images'); return; }
			if (UPLOAD_TEXT_PATTERN.test(label)) caps.add('documents');
		});
		return caps;
	}

	/* detectAuthoringSignals(doc) → capability ids (CAPABILITY_IDS order)
	   with at least one signal on the page. Advisory only — callers must
	   never auto-tick a capability from this; it only prompts a check. Each
	   heuristic is wrapped individually so one bad selector cannot take the
	   whole scan down, matching shared/element-detect.js's convention. */
	function detectAuthoringSignals(doc) {
		const caps = new Set();
		[fileInputSignals, contentEditableSignals, richTextEditorSignals, uploadButtonSignals].forEach(detector => {
			try { detector(doc).forEach(c => caps.add(c)); } catch (e) { /* swallow — advisory only */ }
		});
		return CAPABILITY_IDS.filter(id => caps.has(id));
	}

	return { CAPABILITY_IDS, detectAuthoringSignals };
}));
