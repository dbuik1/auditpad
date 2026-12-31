/* Auditpad — page identity, shared by the Workbench and the Scanner.
   A Scanner export reaches the Workbench as pages named by address, and
   merge-import files each one under the sample page whose address matches.
   The Scanner's sample plan, coverage and export compare addresses the
   same way, so both products take the matching form from this one file:
   a page either side treats as the same page is the same page on the
   other.
   This file serves both products: the Workbench loads it before
   workbench-evidence.js, and the Scanner ships a byte-identical mirror at
   extension/shared/workbench-page-identity.js (an extension can only load
   files inside its own directory), loaded before sample-plan.js.
   node tools/sync-mirrors.js copies this file over the mirror. UMD:
   browser global `WorkbenchPageIdentity`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.WorkbenchPageIdentity = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	// A fragment that names an app screen (#/basket, #!/orders) rather than a
	// place on the page. An ordinary anchor or skip-link target is not one.
	function routeFragment(url) {
		const text = String(url || '').trim();
		const at = text.indexOf('#');
		if (at < 0) return '';
		const fragment = text.slice(at);
		return /^#!?\//.test(fragment) || /^#!/.test(fragment) ? fragment : '';
	}

	// The storage form: the address as given, without an anchor fragment. An
	// app screen's fragment stays, because it names a different screen.
	function withoutAnchor(url) {
		const text = String(url || '').trim();
		return text.split('#')[0] + routeFragment(text);
	}

	// Relative and unparseable addresses still need a matching key.
	function loosePageUrl(url) {
		return String(url || '').trim().split('#')[0].replace(/\/+$/, '').toLowerCase();
	}

	// The matching form of a page address. The scheme, host and path fold to
	// lower case: browsers fold the first two, and a page typed into the plan
	// as /Library is the /library a case-blind server serves. The query keeps
	// its case, because its values are often case-sensitive identifiers
	// (?id=Ab and ?id=ab are two records). Trailing slashes and anchor fragments go, and
	// an app screen's fragment stays, so example.org/a and example.org/a#main
	// are one page while example.org/#/basket and example.org/#/payment are two.
	function normalisePageUrl(url) {
		const text = String(url || '').trim();
		if (!text) return '';
		const route = routeFragment(text);
		const base = text.split('#')[0];
		let parsed = null;
		try { parsed = /^[a-z][a-z0-9+.-]*:\/\//i.test(base) ? new URL(base) : null; } catch (error) { parsed = null; }
		if (!parsed || !parsed.host) return loosePageUrl(text) + route;
		const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
		return `${parsed.protocol}//${parsed.host}${pathname}${parsed.search}${route.replace(/^(#!?\/.*?)\/+$/, '$1')}`;
	}

	// Whether a page an automatic scan was sent to is the page it landed on.
	// A move to https, to or from www. and a trailing slash keep the page; a
	// different path or app screen, such as a sign-in page, does not. The
	// query is left out, because sites add tracking or language values.
	function sameLandingPage(target, landed) {
		const key = url => {
			const text = String(url || '').trim();
			let parsed = null;
			try { parsed = new URL(text.split('#')[0]); } catch (error) { return loosePageUrl(text) + routeFragment(text); }
			return `${parsed.hostname.toLowerCase().replace(/^www\./, '')}${parsed.port ? `:${parsed.port}` : ''}${parsed.pathname.replace(/\/+$/, '')}${routeFragment(text)}`;
		};
		return key(target) === key(landed);
	}

	return {
		normalisePageUrl,
		loosePageUrl,
		routeFragment,
		withoutAnchor,
		sameLandingPage,
	};
}));
