/* Auditpad Scanner — Workbench bridge origin allow-list.
   The bridge injects a content script into the active tab and hands it the
   whole findings export. A page that merely carries the Workbench's marker
   attribute must not be enough to receive that export, so the worker checks
   the tab's origin against this list before any script reaches the page.
   Pure logic — no browser APIs — so Node smoke tests can drive it directly.
   Loadable in the browser (global `ScannerBridgeOrigins`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerBridgeOrigins = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// The published Workbench origin. Any other origin needs the panel's
	// Workbench address setting. That includes a local server, because the
	// site being audited often runs on one, and the account's github.io host,
	// because every project page on the account shares it. A file:// tab needs
	// the setting too: every local file shares the one opaque 'file://' origin,
	// so the saved address must name the exact file the Workbench lives in.
	const DEFAULT_ORIGINS = Object.freeze([
		'https://auditpad.org',
	]);

	// Where the published Workbench lives, for the panel's Open the Workbench
	// action when no address of the auditor's own is saved.
	const HOSTED_WORKBENCH_URL = 'https://auditpad.org/workbench/';

	// Reduce free text (a full URL, or a bare origin, with or without a path)
	// to a scheme+host+port origin, or '' when it is not an http(s) origin.
	function normaliseOrigin(text) {
		const raw = String(text || '').trim();
		if (!raw) return '';
		let url;
		try { url = new URL(raw); } catch (err) { return ''; }
		if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
		if (!url.hostname) return '';
		return url.origin.toLowerCase();
	}

	// The origin of a tab URL: 'file://' for local files, the http(s) origin
	// otherwise, '' for anything the bridge cannot reach.
	function originOf(tabUrl) {
		const raw = String(tabUrl || '').trim();
		if (/^file:/i.test(raw)) return 'file://';
		return normaliseOrigin(raw);
	}

	// A file:// address reduced to scheme + path, with query and hash
	// dropped so a saved address still matches a tab that carries either.
	// The path keeps its case: file systems that distinguish it exist.
	// Returns '' for anything that is not a file:// address.
	function normaliseFileTarget(text) {
		const raw = String(text || '').trim();
		if (!raw) return '';
		let url;
		try { url = new URL(raw); } catch (err) { return ''; }
		if (url.protocol !== 'file:') return '';
		if (!url.pathname || url.pathname === '/') return '';
		return `file://${url.pathname}`;
	}

	// An http(s) address reduced to origin + path, with query and hash
	// dropped: the path is where Open the Workbench goes, the origin is what
	// the bridge gate compares. Returns '' for anything that is not http(s).
	function normaliseWebAddress(text) {
		const origin = normaliseOrigin(text);
		if (!origin) return '';
		const url = new URL(String(text).trim());
		return `${origin}${url.pathname || '/'}`;
	}

	// The panel's Workbench address field takes either kind: the full http(s)
	// address of the Workbench page, or the full file:// address of a locally
	// opened Workbench. A value saved as a bare origin stays valid for every
	// reader, so no stored setting needs rewriting.
	function normaliseAddress(text) {
		return normaliseWebAddress(text) || normaliseFileTarget(text);
	}

	// True when the bridge may inject into a tab at `tabUrl`. `extraAddress`
	// is the auditor's own Workbench address from the panel settings.
	function isAllowed(tabUrl, extraAddress) {
		const origin = originOf(tabUrl);
		if (!origin) return false;
		if (origin === 'file://') {
			const target = normaliseFileTarget(tabUrl);
			const saved = normaliseFileTarget(extraAddress);
			return !!target && !!saved && target === saved;
		}
		if (DEFAULT_ORIGINS.includes(origin)) return true;
		const extra = normaliseOrigin(extraAddress);
		return !!extra && extra === origin;
	}

	// The one-line refusal the panel shows next to the pressed button.
	function refusalMessage(tabUrl) {
		const origin = originOf(tabUrl);
		if (origin === 'file://') {
			return 'No open Workbench tab was found. The active tab is a local file, not the saved Workbench address. Open Auditpad Workbench, or save this file\'s full address in Settings under Workbench address.';
		}
		if (origin) {
			return `No open Workbench tab was found. The active tab (${origin}) is not a known Workbench address. Open Auditpad Workbench, or add this address in Settings under Workbench address.`;
		}
		return 'No open Workbench tab was found. Open Auditpad Workbench, or add its address in Settings under Workbench address.';
	}

	// The address Open the Workbench opens: the auditor's saved address,
	// path included, else the published Workbench. A saved bare origin
	// carries no path: a published origin opens the published Workbench,
	// any other opens at its root.
	function workbenchUrlToOpen(savedAddress) {
		const file = normaliseFileTarget(savedAddress);
		if (file) return file;
		const address = normaliseWebAddress(savedAddress);
		if (!address) return HOSTED_WORKBENCH_URL;
		const origin = normaliseOrigin(address);
		if (address === `${origin}/` && DEFAULT_ORIGINS.includes(origin)) return HOSTED_WORKBENCH_URL;
		return address;
	}

	return { DEFAULT_ORIGINS, HOSTED_WORKBENCH_URL, workbenchUrlToOpen, normaliseOrigin, normaliseWebAddress, normaliseFileTarget, normaliseAddress, originOf, isAllowed, refusalMessage };
}));
