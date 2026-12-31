/* Auditpad Scanner — assistive-technology preview logic.
   The AT stage cannot automate a screen reader, Dragon
   or Read&Write — instead it gives the auditor something concrete to compare:
   an expected-announcement preview (what a screen reader SHOULD say for
   each control, from its computed accessible name, role and states) and a
   speakable-names list for the Dragon pass (visible label vs accessible
   name, SC 2.5.3 Label in Name — the spoken command "click <visible
   label>" only works when the accessible name contains the visible text).
   The content script collects the raw control data from the live page;
   this module formats and judges it. Pure logic — no browser APIs — so
   Node smoke tests can drive it directly. Loadable in the browser (global
   `ScannerAtPreview`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerAtPreview = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// Spoken role words. Real engines vary in wording and
	// order — the preview is a comparison aid, not a transcript, and the UI
	// copy says so.
	const ROLE_SPOKEN = {
		'link': 'link',
		'button': 'button',
		'edit': 'edit',
		'textarea': 'edit',
		'searchbox': 'search edit',
		'checkbox': 'check box',
		'radio': 'radio button',
		'combobox': 'combo box',
		'listbox': 'list box',
		'slider': 'slider',
		'spinbutton': 'spin button',
		'switch': 'switch',
		'tab': 'tab',
		'menuitem': 'menu item',
	};

	/* One control's expected announcement: "name, role, states" — e.g.
	   "Search the site, search edit" or "Terms accepted, check box, not
	   checked". A control with no accessible name announces only its role,
	   which is itself the finding to chase. */
	function expectedAnnouncement(control) {
		const c = control || {};
		const parts = [];
		if (c.name) parts.push(String(c.name));
		parts.push(ROLE_SPOKEN[c.role] || String(c.role || 'control'));
		(Array.isArray(c.states) ? c.states : []).forEach(state => parts.push(String(state)));
		return { text: parts.join(', '), unnamed: !c.name };
	}

	// Speech-normalisation for the label-in-name comparison: lowercase,
	// punctuation to spaces, whitespace collapsed — "Submit now!" and
	// "submit now" must compare equal.
	function normaliseSpoken(text) {
		return String(text || '')
			.toLowerCase()
			.replace(/[^a-z0-9À-ɏ\s]/gi, ' ')
			.replace(/\s+/g, ' ')
			.trim();
	}

	/* The Dragon pass list (SC 2.5.3): every control that presents visible
	   text gets the spoken command that ought to work, and a mismatch flag
	   when the accessible name does not contain the visible label — a
	   Dragon user saying what they see would fail to invoke it. Controls
	   with no visible text (icon-only) are excluded: there is nothing
	   visible to say, which is a naming question for the screen-reader pass,
	   not a 2.5.3 one. */
	function speakableNames(controls) {
		const entries = [];
		(controls || []).forEach(control => {
			const visible = String(control.visibleText || '').trim();
			if (!visible) return;
			const spokenVisible = normaliseSpoken(visible);
			if (!spokenVisible) return;
			const spokenName = normaliseSpoken(control.name);
			// White space alone never makes a mismatch: rendered text breaks
			// words at block boundaries that the computed name can run together.
			const ok = spokenName.indexOf(spokenVisible) !== -1
				|| spokenName.replace(/\s+/g, '').indexOf(spokenVisible.replace(/\s+/g, '')) !== -1;
			entries.push({
				selector: control.selector || '',
				visibleText: visible,
				name: String(control.name || ''),
				sayCommand: `Click ${visible}`,
				ok,
			});
		});
		return { entries, mismatchCount: entries.filter(e => !e.ok).length };
	}

	return { ROLE_SPOKEN, expectedAnnouncement, normaliseSpoken, speakableNames };
}));
