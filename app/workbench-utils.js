/* Auditpad Workbench — shared pure utilities.
   The first module extracted from the script.js monolith,
   setting the extension's shared/ pattern for the Workbench: pure logic —
   no DOM access, no state — authored here once, loaded by index.html
   before script.js (which delegates), and smoke-testable directly in Node
   (tests/js/smoke_workbench_utils.js) without a jsdom UI drive.
   UMD: browser global `WorkbenchUtils`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(() => require('./workbench-copy.js'), () => require('./picker-markup.js'), () => require('./workbench-pack-trust.js'));
	} else {
		root.WorkbenchUtils = factory(() => root.WorkbenchCopy, () => root.FettlePicker, () => root.WorkbenchPackTrust);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (copy, picker, trust) {
	'use strict';

	// The Workbench's own version, the counterpart of the Scanner's manifest
	// version. Exports stamp it as their producer and the Tools menu shows it;
	// make_share_package.py reads this literal and refuses to build when
	// distribution/versions.json disagrees with it.
	const WORKBENCH_VERSION = '0.10.0';

	// The one deep copy on the Workbench side. Recursive rather than a JSON
	// round-trip so a key holding `undefined` survives and the same record
	// cloned through two modules stays deep-equal, which is what makes two
	// runs over one input produce identical drafts.
	function clone(value) {
		if (Array.isArray(value)) return value.map(clone);
		if (value && typeof value === 'object') {
			const copy = {};
			Object.keys(value).forEach(key => { copy[key] = clone(value[key]); });
			return copy;
		}
		return value;
	}

	function escapeHtml(s) {
		return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	}

	// The Workbench's one icon set: Lucide glyphs (ISC License, text in
	// vendor/lucide/LUCIDE-LICENSE.txt) on their own 24-unit drawing, scaled
	// to 16px by the viewBox, 1.75 stroke, currentColor, sized in em by .icon
	// so it tracks the text beside it. Every icon is hidden from assistive
	// technology: the control's own visible or accessible name carries the
	// meaning, so an icon never has to be read out as well. Each glyph keeps
	// one meaning everywhere it appears, and the comment above it names that
	// meaning. The stylesheet's three mask images (--icon-chevron,
	// --icon-warning, --icon-check) are the only drawings kept elsewhere,
	// because CSS cannot read this table.
	const ICON_OPEN = '<svg class="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
	const ICON_GLYPHS = Object.freeze({
		// cross – close, and nothing else
		cross: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
		// trash – delete
		trash: '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
		// ellipsis – more actions on the thing beside it
		more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
		// circled cross – a No answer or a failed result
		fail: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
		// check – selected, done, Yes
		check: '<path d="M20 6 9 17l-5-5"/>',
		// chevron-down – an open disclosure, rotated by CSS when it is closed;
		// beside chevron-up, move one place down a list
		chevronDown: '<path d="m6 9 6 6 6-6"/>',
		// info – advisory notes and hints
		info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
		// minus – not applicable
		minus: '<path d="M5 12h14"/>',
		// warning – caution states
		warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
		// calendar – opens the calendar beside a full date
		calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
		// chevron-up – move one place up a list
		chevronUp: '<path d="m18 15-6-6-6 6"/>',
		arrowUp: '<path d="M12 20V4m-7 7 7-7 7 7"/>',
		arrowDown: '<path d="M12 4v16m-7-7 7 7 7-7"/>',
		// chevron-right – a step forward, the disclosure chevron turned a quarter
		chevronRight: '<path d="m9 18 6-6-6-6"/>',
		// chevron-left – a step back: Previous, and back to the list of Settings
		// pages
		chevronLeft: '<path d="m15 18-6-6 6-6"/>',
		// dashed circle – a check not yet answered, and the jump to the next one
		unanswered: '<path d="M10.1 2.182a10 10 0 0 1 3.8 0"/><path d="M13.9 21.818a10 10 0 0 1-3.8 0"/><path d="M17.609 3.721a10 10 0 0 1 2.69 2.7"/><path d="M2.182 13.9a10 10 0 0 1 0-3.8"/><path d="M20.279 17.609a10 10 0 0 1-2.7 2.69"/><path d="M21.818 10.1a10 10 0 0 1 0 3.8"/><path d="M3.721 6.391a10 10 0 0 1 2.7-2.69"/><path d="M6.391 20.279a10 10 0 0 1-2.69-2.7"/>',
		// plus – add
		plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
		// flag – a finding
		flag: '<path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528"/>',
		// camera – capturing a screenshot
		camera: '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
		// external link – a destination that opens outside this window
		external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
		// eye – something to look at by hand
		eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
		// sparkle – marks every AI trigger and AI result; the word AI beside it
		// carries the meaning
		ai: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
		// element – an element on the page, as it is logged against a page
		element: '<path d="M12.034 12.681a.498.498 0 0 1 .647-.647l9 3.5a.5.5 0 0 1-.033.943l-3.444 1.068a1 1 0 0 0-.66.66l-1.067 3.443a.5.5 0 0 1-.943.033z"/><path d="M5 3a2 2 0 0 0-2 2"/><path d="M19 3a2 2 0 0 1 2 2"/><path d="M5 21a2 2 0 0 1-2-2"/><path d="M9 3h1"/><path d="M9 21h2"/><path d="M14 3h1"/><path d="M3 9v1"/><path d="M21 9v2"/><path d="M3 14v1"/>',
		// two people – content people can add
		people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
		// circle with a slash – could not test
		cantTest: '<circle cx="12" cy="12" r="10"/><line x1="9" x2="15" y1="15" y2="9"/>',
		// circle with a tick – everything is saved
		saved: '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
		// lightbulb – a tip, and only a tip
		tip: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
		// magnifier – Find
		search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
		// cog – Settings
		settings: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
		lock: '<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/>',
		// folder – auto-save to a file you choose
		folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
		// overlapping pages – copy to the clipboard
		copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5v-1a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h1"/>',
		// arrows move items, chevrons open disclosures
		arrowUp: '<path d="M12 20V4m-7 7 7-7 7 7"/>',
		arrowDown: '<path d="M12 4v16m-7-7 7 7 7-7"/>',
		// download – back up now
		download: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
		// library – All audits
		library: '<rect width="8" height="18" x="3" y="3" rx="1"/><path d="M7 3v18"/><path d="M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z"/>',
		// list with ticks – Linear mode
		listChecks: '<path d="M13 5h8"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/>',
		// footprints – Guided mode
		footprints: '<path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/><path d="M16 17h4"/><path d="M4 13h4"/>',
		// file – the page a finding is on
		page: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/>',
		// file with an arrow in – import a file into the audit
		fileImport: '<path d="M14 2v5a1 1 0 001 1h5"/><path d="M4 11V4a2 2 0 012-2h8a2.4 2.4 0 011.706.706l3.588 3.588A2.4 2.4 0 0120 8v12a2 2 0 01-2 2H6a2 2 0 01-2-2v-1"/><path d="M4 15h8"/><path d="m9 18 3-3-3-3"/>',
		// file with an arrow out – a report export format
		fileExport: '<path d="M14 2v5a1 1 0 001 1h5"/><path d="M4 9.344V4a2 2 0 012-2h8a2.4 2.4 0 011.706.706l3.588 3.588A2.4 2.4 0 0120 8v12a2 2 0 01-2 2H6a2 2 0 01-1.821-1.172"/><path d="m7 12-3 3"/><path d="m7 18-3-3h8"/>',
		// circling arrows – start the retest
		refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
		// chevrons apart – expand every section
		expandAll: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
		// chevrons together – collapse every section
		collapseAll: '<path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/>',
		// clock with a back arrow – release notes
		history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
		// clipboard – a check, as Find lists it
		clipboardCheck: '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
		// list – a section of the audit
		list: '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>',
		// keyboard – a command on the page
		keyboard: '<path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>',
		// three lines – an item in the Tools menu
		menu: '<path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h16"/>',
	});

	// An unknown name throws, so a mistyped glyph fails the boot rather than
	// leaving a control without its icon.
	function glyph(name) {
		if (!Object.prototype.hasOwnProperty.call(ICON_GLYPHS, name)) throw new Error(`Unknown icon: ${name}`);
		return ICON_GLYPHS[name];
	}

	function fieldInfo(anchor, id, term) {
		if (!term) return anchor;
		if (term === 'locked') return trust().infoHTML(id, term, anchor);
		const [name, text] = copy().fieldNotes[term];
		const label = copy().reportExports.formatNote(name);
		return `<div class="format-row">${anchor}${picker().infoButtonHTML(id, label)}</div>${picker().infoNoteHTML(id, text)}`;
	}

	function icon(name) {
		return `${ICON_OPEN}${glyph(name)}</svg>`;
	}

	// index.html's static icons are empty <svg data-icon="name"> elements
	// that keep their own size and class, so the space is held before the
	// drawing arrives. This draws each one that is still empty.
	function fillIcons(root) {
		root.querySelectorAll('svg[data-icon]').forEach(svg => {
			if (svg.firstChild) return;
			svg.innerHTML = glyph(svg.getAttribute('data-icon'));
		});
	}

	// A base64 image data URL and nothing else. A prefix check alone is
	// unsafe: `data:image/png;base64,AAA" onerror="..."` starts with
	// `data:image/` yet carries an attribute-breakout payload, so imported/
	// round-tripped findings could smuggle stored XSS through a screenshot
	// field. This rejects any value whose entire content is not a
	// well-formed base64 image URL; use it both when accepting external
	// data and immediately before rendering into an <img src>.
	const SAFE_IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
	// ~12 MB of base64 — comfortably larger than a compressed evidence
	// screenshot, small enough that a garbage payload cannot blow the
	// localStorage quota on import before it is even validated.
	const MAX_IMPORT_IMAGE_CHARS = 12 * 1024 * 1024;

	// A screenshot runs to hundreds of kilobytes, and every render of the
	// issues behind a keystroke checks each one again. The verdict depends on
	// the string alone, so it is kept for the strings seen most recently.
	const SAFE_IMAGE_MEMO_LIMIT = 512;
	const safeImageMemo = new Map();

	// Returns the safe URL or '' — never throws.
	function safeImageSrc(src) {
		const raw = src == null ? '' : String(src);
		if (raw.length < 256) {
			const short = raw.trim();
			return SAFE_IMAGE_DATA_URL.test(short) ? short : '';
		}
		const known = safeImageMemo.get(raw);
		if (known !== undefined) return known;
		const value = raw.trim();
		const result = SAFE_IMAGE_DATA_URL.test(value) ? value : '';
		if (safeImageMemo.size >= SAFE_IMAGE_MEMO_LIMIT) safeImageMemo.delete(safeImageMemo.keys().next().value);
		safeImageMemo.set(raw, result);
		return result;
	}

	// The sentence a Scanner export may carry beside a screenshot to say which
	// page view was on, for example "Page shown in greyscale". It is imported
	// text, so it is reduced to one line of plain text of bounded length
	// before anything stores, renders or writes it; a non-string is no label.
	// The bound holds a page view of 120 characters and the full name of the
	// page state the picture was taken in.
	const PAGE_VIEW_CHARS = 120;
	const MAX_IMAGE_VIEW_CHARS = 450;

	function cleanImageView(value, limit = MAX_IMAGE_VIEW_CHARS) {
		if (typeof value !== 'string') return '';
		return Array.from(value.replace(/\s+/g, ' ').trim()).slice(0, limit).join('').trim();
	}

	// A finding's label describes its first stored screenshot and nothing
	// else: it is returned only while `firstImage` (the first screenshot a
	// reader derived from the finding) is that stored first image. A scalar
	// `image` that differs from it would be read ahead of it, so the label
	// is withheld.
	function findingScreenshotView(finding, firstImage) {
		const view = cleanImageView(finding && finding.screenshotView);
		if (!view || !finding) return '';
		const first = Array.isArray(finding.images) && typeof finding.images[0] === 'string' ? finding.images[0].trim() : '';
		const scalar = typeof finding.image === 'string' ? finding.image.trim() : '';
		if (scalar && scalar !== first) return '';
		return first && first === firstImage ? view : '';
	}

	// Names one picture among a finding's own, by its length and its last
	// characters, so its words can find it without holding it again.
	// generate_report.py picture_key is the same rule.
	const PICTURE_KEY_CHARS = 4096;

	function pictureKey(image) {
		const text = String(image == null ? '' : image).trim();
		let hash = 0x811c9dc5;
		for (let at = Math.max(0, text.length - PICTURE_KEY_CHARS); at < text.length; at++) {
			hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193) >>> 0;
		}
		return `${text.length}-${hash.toString(16).padStart(8, '0')}`;
	}

	const cleanCaption = value => (typeof value === 'string' ? value.trim() : '');

	// The caption and page view of one of a finding's pictures. A picture the
	// finding names has only the words beside its name; the words the finding
	// itself holds describe a first picture it doesn't name.
	// generate_report.py finding_picture_words is the same rule.
	function findingPictureWords(finding, image, isFirst) {
		const listed = (Array.isArray(finding?.pictureWords) ? finding.pictureWords : [])
			.filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry));
		const key = listed.length ? pictureKey(image) : '';
		const entry = listed.find(item => item.picture === key);
		if (entry) return { caption: cleanCaption(entry.caption), view: cleanImageView(entry.view) };
		if (!isFirst) return { caption: '', view: '' };
		return { caption: cleanCaption(finding?.screenshotCaption), view: findingScreenshotView(finding, image) };
	}

	const findingPictures = (finding, images) => images
		.map((image, index) => ({ image, ...findingPictureWords(finding, image, index === 0) }));

	// Stores the words of a finding's pictures, given in the order it holds
	// them. The first picture's stay in the fields every version reads. The list
	// names every picture, so one without words never takes another's when an
	// older version removes the picture before it.
	function setFindingPictureWords(finding, pictures) {
		const [first] = pictures;
		if (first?.caption) finding.screenshotCaption = first.caption;
		else delete finding.screenshotCaption;
		if (first?.view) finding.screenshotView = first.view;
		else delete finding.screenshotView;
		if (pictures.length < 2 || !pictures.some(({ caption, view }) => caption || view)) {
			delete finding.pictureWords;
			return;
		}
		finding.pictureWords = pictures.map(({ image, caption, view }) => ({
			picture: pictureKey(image),
			...(caption ? { caption } : {}),
			...(view ? { view } : {}),
		}));
	}

	// The label as its own sentence after an image's alternative text, with
	// one full stop between the two and none doubled.
	function altWithImageView(alt, view) {
		const label = cleanImageView(view);
		if (!label) return alt;
		const text = String(alt == null ? '' : alt).trim();
		if (!text) return label;
		return `${text}${/[.!?]$/.test(text) ? '' : '.'} ${label}`;
	}

	// Only http(s) and mailto reach an href. A stored audit carries URLs
	// typed by whoever authored it, and an imported one carries URLs from
	// whoever sent the file; a `javascript:` href would run on the
	// Workbench origin the moment a link is followed. Returns '' when the
	// value is not a followable address, so the caller renders plain text.
	const SAFE_LINK_SCHEMES = Object.freeze(['http:', 'https:', 'mailto:']);

	function safeLinkHref(url) {
		const value = String(url == null ? '' : url).trim();
		if (!value) return '';
		let parsed;
		try { parsed = new URL(value); } catch (error) { return ''; }
		return SAFE_LINK_SCHEMES.includes(parsed.protocol) ? value : '';
	}

	// ---- Page-scope selection (Site-wide derivation) ----
	// The report's page-scope rules, shared by checklist failures,
	// automated findings and follow-up actions: a selection is validated
	// against the current sample (unknown ids dropped), kept unique in
	// selection order, and Site-wide is exclusive — selecting it collapses
	// the selection to it alone. With `convertAll`, a selection covering
	// every current sample page also folds to Site-wide; callers that
	// preserve individual all-page selections in JSON (the export rule)
	// leave it off and fold only when deriving report labels.
	function normalisePageSelection(pageIds, sampleIds, opts = {}) {
		const convertAll = opts.convertAll === true;
		const sample = Array.isArray(sampleIds) ? sampleIds : [];
		const valid = new Set([...sample, 'site-wide']);
		const unique = [];
		(pageIds || []).forEach(id => {
			if (valid.has(id) && !unique.includes(id)) unique.push(id);
		});
		if (unique.includes('site-wide')) return ['site-wide'];
		if (convertAll && sample.length && sample.every(id => unique.includes(id))) return ['site-wide'];
		return unique;
	}

	// Whether people can add their own content: 'yes', 'no', or '' where the
	// answer is Not sure yet or nobody has given one. An audit marked only by the
	// older declaration, or by a Scanner export, reads as yes.
	function peopleCanAdd(projectDetails) {
		const details = projectDetails && typeof projectDetails === 'object' ? projectDetails : {};
		if (details.peopleCanAdd === 'yes' || details.peopleCanAdd === 'no') return details.peopleCanAdd;
		return details.contentAuthoring === true ? 'yes' : '';
	}

	// The display name for a page id within a sample: the reserved
	// 'site-wide' id gets the report's Site-wide label; an unknown id
	// gives '' so stale references never invent a name.
	function pageNameFrom(samplePages, pageId) {
		if (pageId === 'site-wide') return 'Site-wide';
		const page = (Array.isArray(samplePages) ? samplePages : []).find(p => p && p.id === pageId);
		return page ? page.name : '';
	}

	// Prose list join for report scope labels: "a", "a and b", "a, b and c".
	function joinWords(items) {
		const clean = (items || []).map(item => String(item == null ? '' : item).trim()).filter(Boolean);
		if (!clean.length) return '';
		if (clean.length === 1) return clean[0];
		return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
	}

	// A calendar date for prose: '2026-12-04' reads '4 December 2026'.
	// Anything that is not a plain YYYY-MM-DD date gives '', so each caller
	// chooses its own placeholder.
	const MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
	const QUARTERS = Object.freeze(Array.from({ length: 4 }, (_, i) => Object.freeze([MONTHS[i * 3], MONTHS[i * 3 + 2]])));
	function longDate(iso) {
		const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso == null ? '' : iso).trim());
		if (!match) return '';
		const year = Number(match[1]);
		const month = Number(match[2]);
		const day = Number(match[3]);
		if (month < 1 || month > 12 || day < 1 || day > 31) return '';
		const check = new Date(0);
		check.setUTCFullYear(year, month - 1, day);
		if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
			return '';
		}
		return `${day} ${MONTHS[month - 1]} ${match[1]}`;
	}

	// '2026-06' reads 'June 2026' and '2026-06-09' reads '9 June 2026';
	// anything else gives ''.
	function dateText(value) {
		const text = String(value == null ? '' : value).trim();
		return /^\d{4}-\d{2}$/.test(text) ? longDate(`${text}-01`).replace(/^1 /, '') : longDate(text);
	}

	// The date `days` whole days later, or '' where either is not a date
	// of a four-digit year.
	function addCalendarDays(iso, days) {
		if (!longDate(iso) || !Number.isInteger(days)) return '';
		const date = new Date(`${String(iso).trim()}T00:00:00Z`);
		date.setUTCDate(date.getUTCDate() + days);
		const moved = date.toISOString().slice(0, 10);
		return longDate(moved) ? moved : '';
	}

	// 0 for Monday to 6 for Sunday.
	function weekdayOf(iso) {
		return (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
	}

	function daysInMonth(year, month) {
		const last = new Date(0);
		last.setUTCFullYear(year, month, 0);
		return last.getUTCDate();
	}

	function dateSpanText(start, finish) {
		if (!start || start === finish) return dateText(finish);
		if (!finish) return `from ${dateText(start)}`;
		const from = dateText(start).split(' ');
		const to = dateText(finish).split(' ');
		if (from.length === 3 && to.length === 3 && from[2] === to[2]) from.splice(from[1] === to[1] ? 1 : 2);
		return `${from.join(' ')} to ${to.join(' ')}`;
	}

	/* The report dates an audit records, held to the organisation's setting
	   (the content profile's reportDates). `recorded` is { start, finish,
	   issued }, each YYYY-MM or YYYY-MM-DD. A date without a setting keeps
	   the precision it was recorded with, and no setting adds a day to a
	   month. Planned fixes default to optional own words. */
	function reportDatesInForce(recorded, settings) {
		const given = key => (settings && settings[key]) || {};
		const held = (value, { show }) => {
			const text = String(value == null ? '' : value).trim();
			if (show === 'none' || !dateText(text)) return '';
			return show === 'month' ? text.slice(0, 7) : text;
		};
		const testing = given('testing');
		const issued = given('issued');
		const fixes = given('fixes');
		const finish = held(recorded.finish, testing);
		let start = ['day', 'month'].includes(testing.show) ? '' : held(recorded.start, testing);
		if (finish && start.slice(0, finish.length) > finish) start = '';
		const value = held(recorded.issued, issued);
		return {
			testing: { show: testing.show || '', required: testing.show ? testing.required === true : true, start, finish, text: dateSpanText(start, finish) },
			issued: { show: issued.show || '', required: issued.required === true, value, text: dateText(value) },
			fixes: { show: fixes.show || 'words', required: fixes.show !== 'none' && fixes.required === true },
		};
	}

	function fixDateDisplay(value, show) {
		const kept = String(value || '');
		if (!kept.trim() || show === 'none') return { text: '', fits: true };
		if (show === 'words') return { text: kept.trim(), fits: true };
		const date = /^([0-9]{4})-(?:[0-9]{2}(?:-[0-9]{2})?|Q[1-4])$/.exec(kept);
		let text = '';
		if (date && Number(date[1]) > 0) {
			if (show === 'day' && kept.length === 10) text = longDate(kept);
			if (show === 'month' && kept.length === 7) text = dateText(kept);
			if (show === 'quarter' && kept[5] === 'Q') {
				const [first, last] = QUARTERS[Number(kept[6]) - 1];
				text = `between ${first} and ${last} ${date[1]}`;
			}
		}
		return { text: text || kept, fits: Boolean(text) };
	}

	// The person's own calendar day as YYYY-MM-DD, not the UTC one; an
	// invalid or missing date reads as today.
	function localIsoDate(date) {
		const when = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
		const pad = number => String(number).padStart(2, '0');
		return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
	}

	// A YYYY-MM-DD date the given number of whole months later. A day the
	// target month lacks becomes that month's last day, so 31 January plus
	// one month is 28 or 29 February, never early March. Anything that is
	// not a real calendar date, or a month count that is not an integer,
	// gives ''.
	function addCalendarMonths(iso, months) {
		const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso == null ? '' : iso).trim());
		if (!match || !Number.isInteger(months)) return '';
		const year = Number(match[1]);
		const month = Number(match[2]) - 1;
		const day = Number(match[3]);
		const check = new Date(0);
		check.setUTCFullYear(year, month, day);
		if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month || check.getUTCDate() !== day) return '';
		const total = month + months;
		const targetYear = year + Math.floor(total / 12);
		const targetMonth = ((total % 12) + 12) % 12;
		const lastDay = new Date(0);
		lastDay.setUTCFullYear(targetYear, targetMonth + 1, 0);
		const target = new Date(0);
		target.setUTCFullYear(targetYear, targetMonth, Math.min(day, lastDay.getUTCDate()));
		return target.toISOString().slice(0, 10);
	}

	// A short issue title: the first sentence or line of a description,
	// cut to 120 characters for trackers and report lists. A full stop after
	// an abbreviation or a dotted initialism (e.g., St., vs., U.K.) does not
	// end the sentence, and a long sentence is cut at a word boundary with
	// an ellipsis.
	const TITLE_LIMIT = 120;
	const TITLE_ABBREVIATIONS = Object.freeze(['etc.', 'vs.', 'cf.', 'st.', 'dr.', 'mr.', 'mrs.', 'ms.', 'prof.', 'no.', 'nos.', 'approx.', 'fig.', 'ref.', 'ca.', 'al.', 'inc.', 'ltd.', 'co.']);

	function endsSentence(token, next) {
		if (!/[.!?]["'\u2019\u201d)\]]*$/.test(token)) return false;
		const word = token.replace(/^[("'\u2018\u201c[]+/, '').replace(/["'\u2019\u201d)\]]+$/, '').toLowerCase();
		if (!word.endsWith('.')) return true;
		// A number's full stop followed by a lower-case word is a reference
		// (section 2.1. of the guide), not a sentence end.
		if (/\d\.$/.test(word) && /^[a-z]/.test(next || '')) return false;
		return !TITLE_ABBREVIATIONS.includes(word) && !/^(?:[a-z]{1,2}\.){2,}$/.test(word);
	}

	function firstSentence(text) {
		const tokens = text.match(/\S+/g) || [];
		const taken = [];
		for (let at = 0; at < tokens.length; at += 1) {
			taken.push(tokens[at]);
			if (endsSentence(tokens[at], tokens[at + 1])) break;
		}
		return taken.join(' ');
	}

	function issueTitle(text, fallback) {
		const clean = String(text || '').replace(/\s+/g, ' ').trim();
		const title = firstSentence(clean) || String(fallback || '').trim();
		const characters = Array.from(title);
		if (characters.length <= TITLE_LIMIT) return title;
		const room = TITLE_LIMIT - 3;
		let cut = characters.slice(0, room).join('');
		if (!/\s/.test(characters[room]) && /\s/.test(cut)) cut = cut.replace(/\s+\S*$/, '');
		return `${cut.replace(/[\s,;:\u2013\u2014-]+$/, '')}...`;
	}

	// ---- Checks that could not be tested ----
	// The fourth answer. A check answered this way counts as answered only
	// once it carries a reason, because the report prints the reason beside
	// "Not tested" and an empty one would leave the reader with nothing.
	const NOT_TESTED_ANSWER = 'untested';

	function notTestedReason(record) {
		return String(record && record.untestedReason || '').replace(/\s+/g, ' ').trim();
	}

	function recognisedAnswer(answer, question) {
		if (typeof answer !== 'string' || !answer) return false;
		if (['yes', 'no', 'na', NOT_TESTED_ANSWER].includes(answer)) return true;
		return Array.isArray(question?.options) && question.options.some(option =>
			answer === (typeof option === 'string' ? option : option?.value));
	}

	// 'unanswered', 'needs-reason' (the fourth answer without its reason),
	// or 'answered'. Every progress and coverage count reads this one rule.
	function answerCompleteness(record, question) {
		const answer = record && typeof record === 'object' ? record.answer : '';
		if (!recognisedAnswer(answer, question)) return 'unanswered';
		if (answer === NOT_TESTED_ANSWER && !notTestedReason(record)) return 'needs-reason';
		return 'answered';
	}

	function isAnswerComplete(record, question) {
		return answerCompleteness(record, question) === 'answered';
	}

	// A follow-up check is on screen only while its parent holds the failing
	// answer that opens it. An answer given earlier stays stored after the
	// parent changes, but it no longer describes the audit, so every result,
	// count and report reads the checklist through this rule. `checks` maps a
	// check's id to its `failOn` and, for a follow-up, its `parent`.
	function followUpOffered(questionId, checklist, checks) {
		const parentId = checks && checks[questionId] && checks[questionId].parent;
		const failOn = parentId && checks[parentId] && checks[parentId].failOn;
		if (!failOn) return true;
		const parent = checklist && checklist[parentId];
		return !!parent && parent.answer === failOn;
	}

	function offeredChecklist(checklist, checks) {
		const held = checklist && typeof checklist === 'object' && !Array.isArray(checklist) ? checklist : {};
		return Object.fromEntries(Object.entries(held).filter(([id]) => followUpOffered(id, held, checks)));
	}

	// A gap confined to one browser, with or without one assistive
	// technology. Entries without a browser or a reason are dropped, and a
	// repeated combination keeps its last entry, so a list read from any
	// source has one entry per combination.
	function combinationKey(gap) {
		const browser = String(gap && gap.browser || '').trim().toLowerCase();
		const at = String(gap && gap.assistiveTech || '').trim().toLowerCase();
		return `${browser}|${at}`;
	}

	function normaliseCombinationGaps(value) {
		const byKey = new Map();
		(Array.isArray(value) ? value : []).forEach(item => {
			if (!item || typeof item !== 'object') return;
			const browser = String(item.browser || '').replace(/\s+/g, ' ').trim();
			const assistiveTech = String(item.assistiveTech || '').replace(/\s+/g, ' ').trim();
			const reason = String(item.reason || '').replace(/\s+/g, ' ').trim();
			if (!browser || !reason) return;
			const gap = { browser, assistiveTech, reason };
			byKey.delete(combinationKey(gap));
			byKey.set(combinationKey(gap), gap);
		});
		return Array.from(byKey.values());
	}

	// "NVDA and Firefox", or "Firefox, without assistive technology".
	function combinationLabel(gap) {
		const browser = String(gap && gap.browser || '').trim();
		const at = String(gap && gap.assistiveTech || '').trim();
		return at ? `${at} and ${browser}` : `${browser}, without assistive technology`;
	}

	// The phrase after "Not tested": "with NVDA and Firefox", or "in Firefox".
	function combinationPhrase(gap) {
		const browser = String(gap && gap.browser || '').trim();
		const at = String(gap && gap.assistiveTech || '').trim();
		return at ? `with ${at} and ${browser}` : `in ${browser}`;
	}

	// Contact validation: an empty value is not an error (requiredness is
	// the caller's concern); a non-empty value gets a specific, fixable
	// message or '' when it is acceptable.
	function emailValidationMessage(value) {
		const email = (value || '').trim();
		if (!email) return '';
		if (/\s/.test(email)) return 'Email address must not contain spaces.';
		const parts = email.split('@');
		if (parts.length !== 2 || !parts[0] || !parts[1]) return 'Email address must include one @ sign with text before and after it.';
		const domain = parts[1];
		if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) return 'Email address domain must include a dot, such as example.org.';
		if (domain.split('.').some(part => !part)) return 'Email address domain must not include empty sections.';
		const tld = domain.split('.').pop();
		if (!/^[A-Za-z]{2,}$/.test(tld)) return 'Email address must end with a valid domain suffix, such as .uk or .com.';
		return '';
	}

	function phoneValidationMessage(value) {
		const raw = (value || '').trim();
		if (!raw) return '';
		if (!/^[+\d\s().-]+$/.test(raw)) return 'Phone number can only include digits, spaces, brackets, hyphens, dots, or a leading +.';
		if ((raw.match(/\+/g) || []).length > 1 || (raw.includes('+') && !raw.startsWith('+'))) return 'Use + only at the start of an international phone number.';
		const compact = raw.replace(/[\s().-]/g, '');
		if (compact.startsWith('+')) {
			const digits = compact.slice(1);
			if (!/^\d+$/.test(digits)) return 'Enter digits after the + country code.';
			if (digits.length < 8 || digits.length > 15) return 'International phone numbers should have 8 to 15 digits after the +.';
			return '';
		}
		if (!compact.startsWith('0')) return 'Enter a phone number starting with + country code or 0.';
		if (!/^0\d+$/.test(compact)) return 'Phone numbers starting with 0 should contain digits only after the 0.';
		if (compact.length < 10 || compact.length > 11) return 'Phone numbers starting with 0 should have 10 or 11 digits.';
		return '';
	}

	/* ---- WCAG 2.2 criterion model ------------------------------------------
	   Every function here is pure: it reads no audit state and touches no
	   DOM. wcagUrlForCriterion takes its anchor configuration as a
	   parameter rather than reading the report content contract, because
	   this file loads before that one – parameterising keeps the module free
	   of load-order assumptions entirely. */

	const wcagCriteria = [
	{ value: '1.1.1', text: '1.1.1 Non-text Content' },
	{ value: '1.2.1', text: '1.2.1 Audio-only and Video-only (Prerecorded)' },
	{ value: '1.2.2', text: '1.2.2 Captions (Prerecorded)' },
	{ value: '1.2.3', text: '1.2.3 Audio Description or Media Alternative (Prerecorded)' },
	{ value: '1.2.4', text: '1.2.4 Captions (Live)' },
	{ value: '1.2.5', text: '1.2.5 Audio Description (Prerecorded)' },
	{ value: '1.3.1', text: '1.3.1 Info and Relationships' },
	{ value: '1.3.2', text: '1.3.2 Meaningful Sequence' },
	{ value: '1.3.3', text: '1.3.3 Sensory Characteristics' },
	{ value: '1.3.4', text: '1.3.4 Orientation' },
	{ value: '1.3.5', text: '1.3.5 Identify Input Purpose' },
	{ value: '1.4.1', text: '1.4.1 Use of Color' },
	{ value: '1.4.2', text: '1.4.2 Audio Control' },
	{ value: '1.4.3', text: '1.4.3 Contrast (Minimum)' },
	{ value: '1.4.4', text: '1.4.4 Resize Text' },
	{ value: '1.4.5', text: '1.4.5 Images of Text' },
	{ value: '1.4.10', text: '1.4.10 Reflow' },
	{ value: '1.4.11', text: '1.4.11 Non-text Contrast' },
	{ value: '1.4.12', text: '1.4.12 Text Spacing' },
	{ value: '1.4.13', text: '1.4.13 Content on Hover or Focus' },
	{ value: '2.1.1', text: '2.1.1 Keyboard' },
	{ value: '2.1.2', text: '2.1.2 No Keyboard Trap' },
	{ value: '2.1.4', text: '2.1.4 Character Key Shortcuts' },
	{ value: '2.2.1', text: '2.2.1 Timing Adjustable' },
	{ value: '2.2.2', text: '2.2.2 Pause, Stop, Hide' },
	{ value: '2.3.1', text: '2.3.1 Three Flashes or Below Threshold' },
	{ value: '2.4.1', text: '2.4.1 Bypass Blocks' },
	{ value: '2.4.2', text: '2.4.2 Page Titled' },
	{ value: '2.4.3', text: '2.4.3 Focus Order' },
	{ value: '2.4.4', text: '2.4.4 Link Purpose (In Context)' },
	{ value: '2.4.5', text: '2.4.5 Multiple Ways' },
	{ value: '2.4.6', text: '2.4.6 Headings and Labels' },
	{ value: '2.4.7', text: '2.4.7 Focus Visible' },
	{ value: '2.4.11', text: '2.4.11 Focus Not Obscured (Minimum)' },
	{ value: '2.4.13', text: '2.4.13 Focus Appearance', level: 'AAA' },
	{ value: '2.5.1', text: '2.5.1 Pointer Gestures' },
	{ value: '2.5.2', text: '2.5.2 Pointer Cancellation' },
	{ value: '2.5.3', text: '2.5.3 Label in Name' },
	{ value: '2.5.4', text: '2.5.4 Motion Actuation' },
	{ value: '2.5.7', text: '2.5.7 Dragging Movements' },
	{ value: '2.5.8', text: '2.5.8 Target Size (Minimum)' },
	{ value: '3.1.1', text: '3.1.1 Language of Page' },
	{ value: '3.1.2', text: '3.1.2 Language of Parts' },
	{ value: '3.2.1', text: '3.2.1 On Focus' },
	{ value: '3.2.2', text: '3.2.2 On Input' },
	{ value: '3.2.3', text: '3.2.3 Consistent Navigation' },
	{ value: '3.2.4', text: '3.2.4 Consistent Identification' },
	{ value: '3.2.6', text: '3.2.6 Consistent Help' },
	{ value: '3.3.1', text: '3.3.1 Error Identification' },
	{ value: '3.3.2', text: '3.3.2 Labels or Instructions' },
	{ value: '3.3.3', text: '3.3.3 Error Suggestion' },
	{ value: '3.3.4', text: '3.3.4 Error Prevention (Legal, Financial, Data)' },
	{ value: '3.3.7', text: '3.3.7 Redundant Entry' },
	{ value: '3.3.8', text: '3.3.8 Accessible Authentication (Minimum)' },
	{ value: '4.1.2', text: '4.1.2 Name, Role, Value' },
	{ value: '4.1.3', text: '4.1.3 Status Messages' },
	];

	function criterionSortKey(text) {
		const nums = String(text || '').match(/\d+/g) || [];
		return nums.slice(0, 3).map(n => Number(n));
	}

	function compareCriterionText(a, b) {
		const aa = criterionSortKey(a);
		const bb = criterionSortKey(b);
		for (let i = 0; i < Math.max(aa.length, bb.length, 1); i++) {
			const av = aa[i] ?? 999;
			const bv = bb[i] ?? 999;
			if (av !== bv) return av - bv;
		}
		return String(a || '').localeCompare(String(b || ''));
	}

	// Every Level AAA criterion in WCAG 2.2, whether or not wcagCriteria offers
	// it. generate_statement.py LEVEL_AAA is the same list.
	const LEVEL_AAA_CRITERIA = new Set(['1.2.6', '1.2.7', '1.2.8', '1.2.9', '1.3.6', '1.4.6', '1.4.7', '1.4.8', '1.4.9',
		'2.1.3', '2.2.3', '2.2.4', '2.2.5', '2.2.6', '2.3.2', '2.3.3', '2.4.8', '2.4.9', '2.4.10', '2.4.12', '2.4.13',
		'2.5.5', '2.5.6', '3.1.3', '3.1.4', '3.1.5', '3.1.6', '3.2.5', '3.3.5', '3.3.6', '3.3.9']);

	// A current evidence basis is a JSON array, so this one never matches.
	const CARRIED_RESULT_BASIS = 'previous-audit';

	function isCopiedAnswer(audit, id) {
		const retest = audit?.retest;
		const checked = retest?.recheckedIssues?.checks;
		if (!audit?.checklist?.[id]?.answer || !Array.isArray(retest?.copiedAnswers) || !retest.copiedAnswers.includes(id)) return false;
		if (Array.isArray(checked) && checked.includes(id)) return false;
		const failing = retest.baseIssues?.checks;
		return !Array.isArray(failing) || !failing.some(entry => entry?.questionId === id) || !retestIssueRechecked(audit, 'check', id);
	}

	function isCarriedFailure(audit, kind, id) {
		return Array.isArray(audit?.retest?.copiedAnswers)
			&& (kind === 'check' ? isCopiedAnswer(audit, id) : !retestIssueRechecked(audit, kind, id));
	}

	/* Whether a scan begun since the retest started reported a finding. Pages
	   scanned earlier can sit in an export made since, so its date is no proof. */
	function foundSince(audit, finding) {
		const started = sortableTime(audit.retest?.startedAt);
		if (!started) return false;
		const fresh = new Set((Array.isArray(audit.scannerRuns) ? audit.scannerRuns : [])
			.filter(run => run?.runKey && sortableTime(run.startedAt) >= started).map(run => run.runKey));
		return provenanceRuns(finding?.scannerProvenance).some(run => fresh.has(run.runKey));
	}

	/* Whether a retest has a record that one of its failing issues was checked
	   again: the auditor confirmed it, or changed what was observed, or found
	   it on another page, or a scan begun since the retest reported it. A retest carries last year's answers and findings
	   over, so a failing answer alone is no such record. An issue last year's
	   audit did not hold is this year's own. A retest that recorded no issues
	   to compare with has none to hold back. */
	function retestIssueRechecked(audit, kind, id) {
		const retest = audit?.retest;
		const base = retest?.baseIssues;
		if (!base || typeof base !== 'object') return true;
		const key = String(id ?? '').trim();
		const [list, idKey] = kind === 'finding' ? ['findings', 'findingId'] : ['checks', 'questionId'];
		const last = (Array.isArray(base[list]) ? base[list] : []).find(entry => String(entry?.[idKey] ?? '').trim() === key);
		if (!last) return true;
		const confirmed = retest.recheckedIssues?.[list];
		if (Array.isArray(confirmed) && confirmed.some(entry => String(entry ?? '').trim() === key)) return true;
		const now = kind === 'finding'
			? (Array.isArray(audit.findings) ? audit.findings : []).find(entry => String(entry?.id ?? '').trim() === key)
			: audit.checklist?.[key];
		if (kind === 'finding' && foundSince(audit, now)) return true;
		const words = value => String(value ?? '').replace(/\s+/g, ' ').trim();
		const observed = words(kind === 'finding' ? now?.description : now?.observed);
		if (typeof last.observed === 'string' && observed && observed !== words(last.observed)) return true;
		const pageIds = value => (Array.isArray(value) ? value : []).map(String);
		const sampleNow = pageIds((Array.isArray(audit.samplePages) ? audit.samplePages : []).map(page => page?.id));
		// The recorded scope reads as site-wide when it held every page of last
		// year's sample. `markedPages` keeps the pages as the auditor chose them.
		const before = pageIds(last.markedPages || last.pageIds);
		const recordedSiteWide = pageIds(last.pageIds).includes('site-wide');
		const covered = new Set(before.concat(recordedSiteWide ? pageIds(retest.baseSamplePageIds) : []));
		if (recordedSiteWide && !Array.isArray(retest.baseSamplePageIds)) return false;
		const pages = pageIds(now?.pages);
		const legacyPage = now?.page;
		const marked = pages.length || legacyPage == null || (Array.isArray(retest.copiedAnswers) && !words(legacyPage))
			? pages : [String(legacyPage)];
		const found = !marked.includes('site-wide') ? marked
			// The same site-wide scope as last year names no page found since.
			: before.includes('site-wide') ? [] : sampleNow;
		return found.some(page => !covered.has(page));
	}

	/* A UTC time as the Workbench writes it, or a date alone, spelt so that
	   times sort as text. Any other date reads as missing: a time with no zone
	   means a different moment on each computer. */
	function sortableTime(value) {
		const match = typeof value === 'string'
			&& /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z)?$/.exec(value);
		if (!match || match[1].startsWith('0000')) return '';
		const time = `${match[1]}T${match[2] || '00:00:00'}.${(match[3] || '').padEnd(3, '0')}`;
		const date = new Date(`${time}Z`);
		return !Number.isNaN(date.getTime()) && date.toISOString() === `${time}Z` ? time : '';
	}

	/* Every scan a finding's provenance names: its own, then those listed. */
	function provenanceRuns(provenance) {
		const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
		const runs = [];
		const waiting = isRecord(provenance) ? [provenance] : [];
		while (waiting.length) {
			const run = waiting.pop();
			runs.push(run);
			(Array.isArray(run.runs) ? run.runs : []).filter(isRecord).reverse().forEach(entry => waiting.push(entry));
		}
		return runs;
	}

	/* How the Scanner says each source of a finding was found. It names a way
	   only for a problem the auditor recorded there, and '' is a scan's own. */
	function findingSources(finding) {
		return provenanceRuns(finding?.scannerProvenance)
			.flatMap(run => (Array.isArray(run.sourceFindings) ? run.sourceFindings : []))
			.map(source => source?.source ?? '');
	}

	// A mixed finding keeps its audit credit after merge and on import. A merge
	// records a mixed answer. Without one, only the sources a scan record names
	// can show it, so an older audit keeps the credit it has always printed.
	function mixedFindingSources(finding) {
		if (finding?.mixedSources === true) return true;
		const sources = findingSources(finding);
		return sources.includes('') && sources.some(source => source !== '');
	}

	// generate_report.py tool_reported uses the same source rule.
	function toolReported(finding) {
		return finding?.section === 'p1-automated'
			&& !mixedFindingSources(finding)
			&& findingSources(finding).every(source => source === '');
	}

	/* Whether scans reported every problem a scanned finding describes. An
	   import and a merge record the answer, so without a record it is no.
	   generate_report.py wholly_scanned is the same rule. */
	function whollyScanned(finding) {
		return finding?.includesUnscanned === false && !!finding.scannerProvenance
			&& findingSources(finding).every(source => source === '');
	}

	/* Whether a criterion result set by hand is last year's, carried into a
	   retest and neither confirmed nor changed there. Starting a retest marks
	   each basis; the date also shows one copied over with its basis intact.
	   generate_statement.py result_carried is the same rule. */
	function criterionResultCarried(audit, code) {
		const results = audit?.criterionResults;
		const entry = results && Object.prototype.hasOwnProperty.call(results, code) ? results[code] : null;
		const retest = audit?.retest;
		if (!entry || !retest || typeof retest !== 'object' || Array.isArray(retest) || !Object.keys(retest).length) return false;
		if (entry.basis === CARRIED_RESULT_BASIS) return true;
		const setAt = sortableTime(entry.setAt);
		return setAt !== '' && setAt < sortableTime(retest.startedAt);
	}

	/* Whether a criterion's result set by hand waits for the auditor. Last
	   year's pass, or its not applicable, decides nothing in a retest until
	   the auditor confirms it, so it never hides a failure found since. A
	   failure stands until it is shown to be fixed. */
	function criterionResultPending(audit, code) {
		return criterionResultCarried(audit, code) && audit.criterionResults[code].result !== 'fail';
	}

	// A criterion that can carry a finding but never counts towards Level AA.
	// The code may have its name after it, as in "1.4.6 Contrast (Enhanced)".
	function isLevelAaa(code) {
		return LEVEL_AAA_CRITERIA.has(String(code ?? '').trim().split(/[ \t\n]/)[0]);
	}

	function wcagCriterionFromText(text) {
		const raw = (text || '').trim();
		if (!raw) return null;
		const exact = wcagCriteria.find(c => c.text === raw);
		if (exact) return { wcag: exact.value, wcagText: exact.text };
		const code = (raw.match(/\d+\.\d+(?:\.\d+)?/) || [])[0] || 'custom';
		const known = wcagCriteria.find(c => c.value === code);
		return { wcag: code, wcagText: known?.text || raw };
	}

	function criterionLookupWords(text) {
		return text.toLowerCase()
			.replace(/\bpop[ -]?up/g, 'popup')
			.replace(/\bmodal\b/g, 'dialog')
			.replace(/\balt text\b/g, 'text alternative')
			.split(/[^a-z0-9]+/).filter(Boolean);
	}

	function searchFindingCriteria(query, checklist, questionCriteriaMap) {
		const filter = query.trim().toLowerCase();
		if (!filter) return wcagCriteria;
		const official = wcagCriteria.filter(criterion => criterion.text.toLowerCase().includes(filter));
		const directCodes = new Set(official.map(criterion => criterion.value));
		const words = criterionLookupWords(filter);
		if (!words.length || !/[a-z]/.test(filter)) return official;

		const related = new Set();
		const checks = Object.values(checklist).flat().flatMap(question => question.subQuestion ? [question, question.subQuestion] : [question]);
		for (const check of checks) {
			const codes = questionCriteriaMap[check.id];
			if (!codes?.length) continue;
			const terms = criterionLookupWords([check.shortName, check.text, check.tip].filter(Boolean).join(' '));
			if (words.every(word => terms.some(term => term.startsWith(word) || (word === 'popup' && term.startsWith('dialog'))))) {
				codes.forEach(code => related.add(code));
			}
		}
		return official.concat(wcagCriteria.filter(criterion => related.has(criterion.value) && !directCodes.has(criterion.value)));
	}

	function parseFindingCriteria(value) {
		return (value || '')
			.split(/\n|;/)
			.map(wcagCriterionFromText)
			.filter(Boolean)
			.filter((item, index, arr) => arr.findIndex(other => other.wcag === item.wcag && other.wcagText === item.wcagText) === index);
	}

	function findingCriteria(finding) {
		if (Array.isArray(finding?.wcagCriteria) && finding.wcagCriteria.length) {
			return finding.wcagCriteria
				.map(c => wcagCriterionFromText(c.wcagText || c.text || c.wcag || ''))
				.filter(Boolean);
		}
		// A finding saved with no criterion stores the placeholder code
		// 'custom' and no text. That placeholder names no criterion, so it
		// reads back as none rather than surfacing in a report or export.
		const legacyCode = finding?.wcag === 'custom' ? '' : (finding?.wcag || '');
		const legacy = wcagCriterionFromText(finding?.wcagText || legacyCode);
		return legacy ? [legacy] : [];
	}

	function orderedFindingCriteria(finding) {
		return findingCriteria(finding).slice().sort((a, b) => compareCriterionText(a.wcagText || a.wcag, b.wcagText || b.wcag));
	}

	function findingCriteriaText(finding) {
		return findingCriteria(finding).map(c => c.wcagText).join('\n');
	}

	function findingCriterionSummary(finding) {
		const criteria = findingCriteria(finding);
		if (!criteria.length) return 'General';
		return criteria.map(c => c.wcagText).join('; ');
	}

	function criterionSetKey(criteria) {
		const keys = (criteria || [])
			.map(c => wcagCriterionFromText(c?.wcagText || c?.text || c?.wcag || ''))
			.filter(Boolean)
			.map(c => {
				const code = String(c.wcag || '').trim();
				if (/\d+\.\d+(?:\.\d+)?/.test(code)) return code;
				return `${code}:${c.wcagText || ''}`.toLowerCase();
			});
		return Array.from(new Set(keys)).sort().join('|');
	}

	/** Split a criterion into its code and its name, the shape both the display
	 *  text and the specification anchor are built from. */
	function criterionParts(criterion) {
		const code = String(criterion?.wcag || '').trim();
		const rawText = String(criterion?.wcagText || criterion?.text || '').trim();
		let name = rawText;
		if (code && rawText.startsWith(code)) {
			name = rawText.slice(code.length).trim().replace(/^[-\u2013\u2014]\s*/, '').trim();
		} else {
			name = rawText.replace(/^\d+\.\d+(?:\.\d+)?\s+/, '').trim();
		}
		return { code, name };
	}

	function wcagDisplayText(criterion) {
		const { code, name } = criterionParts(criterion);
		if (!code && !name) return '';
		return code && name ? `${code} \u2013 ${name}` : (name || code);
	}

	/** `wcagConfig` is the report content contract's `wcag` section:
	 *  { anchorStripCharacters, baseUrl }. */
	function wcagUrlForCriterion(criterion, wcagConfig) {
		const { name } = criterionParts(criterion);
		const strippedCharacters = (wcagConfig.anchorStripCharacters || [])
			.map(character => character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
			.join('');
		const anchor = name
			.replace(new RegExp(`[${strippedCharacters}]`, 'g'), '')
			.trim()
			.toLowerCase()
			.replace(/\s+/g, '-');
		const baseUrl = wcagConfig.baseUrl;
		return anchor ? `${baseUrl}#${anchor}` : baseUrl;
	}

	/* ---- Linear workspace components ---------------------------------------
	   The preset table and its derivations, held outside script.js's
	   DOMContentLoaded closure. The preset and the stored overrides arrive as
	   arguments, so every function here is pure; script.js keeps the two `let`s, the storage keys and the
	   modal markup. The table carries keys only: each component's label and
	   description, and each group's name, live in workbench-copy.js under
	   workspaceSettings, read by the same key. `full` and `balanced` differ
	   by the coverage view alone, pinned by tests/js/smoke_workbench_utils.js. */

	const LINEAR_WORKSPACE_PRESETS = ['barebones', 'balanced', 'full'];
	const LINEAR_WORKSPACE_COMPONENTS = [
		{ key: 'answer', group: 'core', locked: true },
		{ key: 'screenshot', group: 'core' },
		{ key: 'followup', group: 'core' },
		{ key: 'pageScope', group: 'core' },
		{ key: 'moduleChooser', group: 'evidence' },
		{ key: 'structuredModules', group: 'evidence' },
		{ key: 'followupStructured', group: 'summary' },
		{ key: 'preview', group: 'review' },
		{ key: 'elementHints', group: 'review' },
		{ key: 'automatedEvidence', group: 'review' },
		{ key: 'automatedPreview', group: 'review' },
		{ key: 'pageSummary', group: 'summary' },
		{ key: 'summaryHelper', group: 'summary' },
		{ key: 'summaryComposer', group: 'summary' },
		{ key: 'summaryJumps', group: 'summary' },
		{ key: 'coverageView', group: 'summary' },
	];

	function normaliseLinearWorkspacePreset(value) {
		return LINEAR_WORKSPACE_PRESETS.includes(value) ? value : 'balanced';
	}

	function linearWorkspacePresetDefaults(preset) {
		const core = {
			answer: true,
			screenshot: true,
			followup: true,
			pageScope: true,
			followupStructured: true,
			moduleChooser: true,
			structuredModules: true,
			preview: true,
			elementHints: true,
			automatedEvidence: true,
			automatedPreview: true,
			pageSummary: true,
			summaryHelper: true,
			summaryComposer: true,
			summaryJumps: false,
			coverageView: true,
		};
		if (preset === 'barebones') {
			return {
				...core,
				pageScope: false,
				moduleChooser: false,
				structuredModules: false,
				preview: false,
				elementHints: false,
				automatedEvidence: false,
				automatedPreview: false,
				pageSummary: false,
				summaryHelper: false,
				summaryComposer: false,
				coverageView: false,
			};
		}
		if (preset === 'balanced') {
			return {
				...core,
				coverageView: false,
			};
		}
		return core;
	}

	function normaliseLinearWorkspaceSettings(raw) {
		const allowed = new Set(LINEAR_WORKSPACE_COMPONENTS.map(component => component.key));
		const result = {};
		if (!raw || typeof raw !== 'object') return result;
		Object.entries(raw).forEach(([key, value]) => {
			if (allowed.has(key) && typeof value === 'boolean') result[key] = value;
		});
		delete result.answer;
		return result;
	}

	function linearWorkspaceEffectiveSettings(preset, settings) {
		return {
			...linearWorkspacePresetDefaults(preset),
			...settings,
			answer: true,
		};
	}

	function linearWorkspaceComponentEnabled(preset, settings, key) {
		return linearWorkspaceEffectiveSettings(preset, settings)[key] !== false;
	}

	// Group order follows first appearance in the table, which is the order
	// the settings dialog's category navigation renders.
	function linearWorkspaceComponentGroups() {
		const groups = [];
		LINEAR_WORKSPACE_COMPONENTS.forEach(component => {
			let group = groups.find(entry => entry.key === component.group);
			if (!group) {
				group = { key: component.group, components: [] };
				groups.push(group);
			}
			group.components.push(component);
		});
		return groups;
	}

	return {
		WORKBENCH_VERSION,
		clone,
		escapeHtml,
		ICON_GLYPHS,
		icon,
		fieldInfo,
		peopleCanAdd,
		fillIcons,
		SAFE_IMAGE_DATA_URL,
		MAX_IMPORT_IMAGE_CHARS,
		safeImageSrc,
		MAX_IMAGE_VIEW_CHARS,
		PAGE_VIEW_CHARS,
		cleanImageView,
		findingScreenshotView,
		pictureKey,
		findingPictureWords,
		findingPictures,
		setFindingPictureWords,
		altWithImageView,
		SAFE_LINK_SCHEMES,
		safeLinkHref,
		normalisePageSelection,
		pageNameFrom,
		joinWords,
		longDate,
		dateText,
		addCalendarDays,
		weekdayOf,
		daysInMonth,
		reportDatesInForce,
		MONTHS,
		QUARTERS,
		fixDateDisplay,
		localIsoDate,
		addCalendarMonths,
		issueTitle,
		NOT_TESTED_ANSWER,
		notTestedReason,
		recognisedAnswer,
		answerCompleteness,
		isAnswerComplete,
		followUpOffered,
		offeredChecklist,
		combinationKey,
		normaliseCombinationGaps,
		combinationLabel,
		combinationPhrase,
		emailValidationMessage,
		phoneValidationMessage,
		wcagCriteria,
		searchFindingCriteria,
		isLevelAaa,
		retestIssueRechecked,
		isCopiedAnswer,
		isCarriedFailure,
		get NOT_CHECKED_AGAIN() { return copy()?.retest?.notCheckedAgain; },
		provenanceRuns,
		sortableTime,
		mixedFindingSources,
		toolReported,
		whollyScanned,
		criterionResultCarried,
		criterionResultPending,
		CARRIED_RESULT_BASIS,
		criterionSortKey,
		compareCriterionText,
		wcagCriterionFromText,
		parseFindingCriteria,
		findingCriteria,
		orderedFindingCriteria,
		findingCriteriaText,
		findingCriterionSummary,
		criterionSetKey,
		wcagDisplayText,
		wcagUrlForCriterion,
		LINEAR_WORKSPACE_PRESETS,
		LINEAR_WORKSPACE_COMPONENTS,
		normaliseLinearWorkspacePreset,
		linearWorkspacePresetDefaults,
		normaliseLinearWorkspaceSettings,
		linearWorkspaceEffectiveSettings,
		linearWorkspaceComponentEnabled,
		linearWorkspaceComponentGroups,
	};
}));
