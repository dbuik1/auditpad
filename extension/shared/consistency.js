/* Auditpad Scanner — cross-sample consistency analysis.
   Cross-page criteria cannot be answered per page: 2.4.2 unique page
   titles, 3.2.3 consistent navigation, 3.2.4 consistent identification
   and 3.2.6 consistent help all compare the sample pages with each
   other. This module has two halves:
   - collectConsistencyRecord(document) runs in the page during a scan and
     records a compact per-page snapshot (title, navigation link
     sequences, help links with their region, link destinations →
     texts);
   - analyseConsistency(pages) is pure logic over the stored snapshots,
     returning advisory flags for the site-wide consistency step. Every
     flag is detected automatically and must be checked by the auditor
     before logging — heuristics compare what pages expose, not what they
     mean.
   UMD: global `ScannerConsistency` in the page/panel, module in Node so
   the smoke tests can drive analyseConsistency with fixture records. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerConsistency = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const NAV_CAP = 5;           // navigation landmarks recorded per page
	const NAV_LINK_CAP = 30;     // links recorded per navigation landmark
	const LINK_CAP = 150;        // distinct destinations recorded per page
	const HELP_TEXT = /\b(help|support|contact|faq|assistance|accessibility)\b/i;
	const FLAG_CAP = 8;          // per flag type, so one messy site cannot flood the review

	function normText(text) {
		return String(text || '').replace(/\s+/g, ' ').trim();
	}

	// Destination key: absolute URL with the fragment stripped, so
	// example.com/about and example.com/about#main compare as one. Kept
	// local rather than delegating to ScannerSamplePlan.stripFragment: this
	// keys link destinations inside a page snapshot, not page records, and
	// the content-script bundle deliberately does not load sample-plan.
	function hrefKey(href) {
		return String(href || '').split('#')[0];
	}

	// The landmark-ish region a link sits in — the 3.2.6 placement signal.
	function regionOf(el) {
		if (!el.closest) return 'other';
		if (el.closest('header, [role="banner"]')) return 'header';
		if (el.closest('nav, [role="navigation"]')) return 'navigation';
		if (el.closest('footer, [role="contentinfo"]')) return 'footer';
		if (el.closest('aside, [role="complementary"]')) return 'aside';
		if (el.closest('main, [role="main"]')) return 'main';
		return 'other';
	}

	/* Runs in the page at scan time. Everything is capped and text-only —
	   the snapshot must stay small enough to sit on every page record in
	   chrome.storage.local. */
	function collectConsistencyRecord(doc) {
		// h1 rides the snapshot beside the title: 2.4.2 is judged against what
		// the page calls itself on the page, and the site-wide title review
		// reads both together.
		const firstHeading = doc.querySelectorAll('h1')[0];
		const record = { title: normText(doc.title), h1: normText(firstHeading && firstHeading.textContent), navs: [], helpLinks: [], links: [] };
		const navEls = Array.from(doc.querySelectorAll('nav, [role="navigation"]')).slice(0, NAV_CAP);
		navEls.forEach(nav => {
			const linkTexts = [];
			nav.querySelectorAll('a[href]').forEach(a => {
				if (linkTexts.length >= NAV_LINK_CAP) return;
				const text = normText(a.textContent) || normText(a.getAttribute('aria-label'));
				if (text) linkTexts.push(text);
			});
			if (linkTexts.length) record.navs.push(linkTexts);
		});
		const seenHrefs = new Set();
		doc.querySelectorAll('a[href]').forEach(a => {
			const href = hrefKey(a.href);
			if (!href || /^javascript:/i.test(href)) return;
			const text = normText(a.textContent) || normText(a.getAttribute('aria-label'));
			if (!text) return;
			if (HELP_TEXT.test(text) && record.helpLinks.length < 20) {
				record.helpLinks.push({ text, href, region: regionOf(a) });
			}
			if (!seenHrefs.has(href) && record.links.length < LINK_CAP) {
				seenHrefs.add(href);
				record.links.push({ href, text });
			}
		});
		record.ways = collectWays(doc);
		return record;
	}

	const SITE_MAP_TEXT = /\bsite\s*-?\s*map\b/i;
	const INDEX_TEXT = /\b(a\s*(?:–|-|to)\s*z|site index)\b/i;
	const CONTENTS_TEXT = /\b(contents|on this page)\b/i;
	const NAV_WAY_MIN_LINKS = 3;

	/* The ways this page offers to find other pages, for the 2.4.5
	   multiple-ways check: navigation landmarks holding several links, a
	   site search, links to a site map or an A–Z index, a breadcrumb trail
	   and a table of contents. Text and markup only, and booleans and a
	   count only, so it costs the stored record next to nothing. */
	function collectWays(doc) {
		if (!doc || typeof doc.querySelectorAll !== 'function' || typeof doc.querySelector !== 'function') return null;
		const ways = { navigation: 0, search: false, siteMap: false, index: false, breadcrumb: false, contents: false };
		doc.querySelectorAll('nav, [role="navigation"]').forEach(nav => {
			const label = `${nav.getAttribute('aria-label') || ''} ${nav.className || ''} ${nav.id || ''}`;
			if (/breadcrumb/i.test(label)) { ways.breadcrumb = true; return; }
			if (CONTENTS_TEXT.test(nav.getAttribute('aria-label') || '')) { ways.contents = true; return; }
			if (nav.querySelectorAll('a[href]').length >= NAV_WAY_MIN_LINKS) ways.navigation += 1;
		});
		if (doc.querySelector('[class*="breadcrumb" i], [aria-label*="breadcrumb" i]')) ways.breadcrumb = true;
		if (doc.querySelector('search, [role="search"], input[type="search"], form[action*="search" i], input[name="q"], input[name="search" i]')) ways.search = true;
		doc.querySelectorAll('a[href]').forEach(a => {
			const text = normText(a.textContent) || normText(a.getAttribute('aria-label'));
			if (!text) return;
			if (SITE_MAP_TEXT.test(text)) ways.siteMap = true;
			if (INDEX_TEXT.test(text)) ways.index = true;
		});
		return ways;
	}

	// ---- Pure analysis ----

	function pageLabel(page) {
		return page.title || page.url || '';
	}

	// The pages that carry a consistency snapshot, in insertion order.
	function recordedPages(pages) {
		const out = [];
		Object.keys(pages || {}).forEach(key => {
			const page = pages[key] || {};
			if (page.consistency && typeof page.consistency === 'object') {
				out.push({ url: page.url || key, label: pageLabel(page), record: page.consistency });
			}
		});
		return out;
	}

	function flag(type, wcag, message, pages, details) {
		return { type, wcag, message, pages: pages || [], details: details || [] };
	}

	/* analyseConsistency(pages) → { pageCount, flags } — advisory flags over
	   the scanned sample. `pages` is the session's pages map. Nothing here
	   judges: every flag says what differed and where, for the auditor to
	   check and log (or dismiss) themselves. */
	function analyseConsistency(pages) {
		const recorded = recordedPages(pages);
		const flags = [];
		if (recorded.length < 2) {
			return { pageCount: recorded.length, flags };
		}

		// 2.4.2 — duplicate and empty titles. Titles should describe the
		// page; two pages sharing one title cannot both be described by it.
		const byTitle = new Map();
		recorded.forEach(p => {
			const title = p.record.title || '';
			if (!byTitle.has(title)) byTitle.set(title, []);
			byTitle.get(title).push(p);
		});
		const emptyTitled = byTitle.get('') || [];
		if (emptyTitled.length) {
			flags.push(flag('empty-title', '2.4.2',
				`${emptyTitled.length} scanned page${emptyTitled.length === 1 ? ' has' : 's have'} no page title.`,
				emptyTitled.map(p => p.url)));
		}
		let duplicateFlags = 0;
		byTitle.forEach((group, title) => {
			if (!title || group.length < 2 || duplicateFlags >= FLAG_CAP) return;
			duplicateFlags += 1;
			flags.push(flag('duplicate-title', '2.4.2',
				`${group.length} pages share the title “${title}”.`,
				group.map(p => p.url)));
		});

		// 3.2.3 — consistent navigation: compare the primary navigation's
		// link-text sequence across pages that have one. Different orders or
		// different sets group the pages; more than one group is a flag.
		const bySignature = new Map();
		recorded.forEach(p => {
			const nav = (p.record.navs && p.record.navs[0]) || null;
			if (!nav || !nav.length) return;
			const signature = nav.join(' | ');
			if (!bySignature.has(signature)) bySignature.set(signature, []);
			bySignature.get(signature).push(p);
		});
		if (bySignature.size > 1) {
			const groups = Array.from(bySignature.entries()).sort((a, b) => b[1].length - a[1].length);
			const majority = groups[0];
			groups.slice(1).forEach(([signature, group]) => {
				if (flags.filter(f => f.type === 'nav-differs').length >= FLAG_CAP) return;
				flags.push(flag('nav-differs', '3.2.3',
					`${group.map(p => p.label).join(', ')} ${group.length === 1 ? 'has' : 'have'} a different main navigation from ${majority[1].length} other page${majority[1].length === 1 ? '' : 's'}.`,
					group.map(p => p.url),
					[`This navigation: ${signature}`, `Most pages: ${majority[0]}`]));
			});
		}

		// 3.2.4 — consistent identification: one destination reached under
		// different link texts on different pages. (The heuristic compares
		// same-destination links — a computable proxy for “components with
		// the same functionality”.)
		const textsByHref = new Map();
		recorded.forEach(p => {
			(p.record.links || []).forEach(link => {
				if (!textsByHref.has(link.href)) textsByHref.set(link.href, new Map());
				const texts = textsByHref.get(link.href);
				if (!texts.has(link.text)) texts.set(link.text, []);
				texts.get(link.text).push(p.url);
			});
		});
		let identificationFlags = 0;
		textsByHref.forEach((texts, href) => {
			if (texts.size < 2 || identificationFlags >= FLAG_CAP) return;
			identificationFlags += 1;
			const variants = Array.from(texts.keys());
			flags.push(flag('inconsistent-identification', '3.2.4',
				`Links to ${href} are named differently across pages: ${variants.map(t => `“${t}”`).join(', ')}.`,
				Array.from(new Set(Array.from(texts.values()).flat())),
				variants));
		});

		// 3.2.6 — consistent help: pages missing a help/contact link that
		// most of the sample has, and help links that move region.
		const withHelp = recorded.filter(p => (p.record.helpLinks || []).length);
		if (withHelp.length >= 2) {
			const withoutHelp = recorded.filter(p => !(p.record.helpLinks || []).length);
			if (withoutHelp.length && withHelp.length >= withoutHelp.length) {
				flags.push(flag('help-missing', '3.2.6',
					`${withoutHelp.map(p => p.label).join(', ')} ${withoutHelp.length === 1 ? 'has' : 'have'} no help or contact link, while ${withHelp.length} other page${withHelp.length === 1 ? '' : 's'} do.`,
					withoutHelp.map(p => p.url)));
			}
			const byRegion = new Map();
			withHelp.forEach(p => {
				const region = p.record.helpLinks[0].region || 'other';
				if (!byRegion.has(region)) byRegion.set(region, []);
				byRegion.get(region).push(p);
			});
			if (byRegion.size > 1) {
				const groups = Array.from(byRegion.entries()).sort((a, b) => b[1].length - a[1].length);
				const majorityRegion = groups[0][0];
				groups.slice(1).forEach(([region, group]) => {
					flags.push(flag('help-placement', '3.2.6',
						`The help link sits in the ${region} on ${group.map(p => p.label).join(', ')}, but in the ${majorityRegion} on most pages.`,
						group.map(p => p.url)));
				});
			}
		}

		return { pageCount: recorded.length, flags };
	}

	return {
		collectConsistencyRecord,
		collectWays,
		analyseConsistency,
	};
}));
